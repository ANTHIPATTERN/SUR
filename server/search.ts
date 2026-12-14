// Builds the /api/search response: resolves endpoints, plans, adds live data, Google legs, fares, CO₂.
import { stations, stationById, km, dateWindow, walks, META, type Station } from "./data.ts";
import { timetable, plan, marginAt, type Endpoint, type Plan, type Inst } from "./engine.ts";
import { snapshot, adjuster, stationAlerts, type Snapshot } from "./realtime.ts";
import { place, candidates, accessTimes, transitRoute, drive, mapsUrl, hasMaps, type Access, type Point, type Mode } from "./maps.ts";
import { nearestBike } from "./bikes.ts";
import { priceJourney, punctuality, type FareLeg } from "./fares.ts";
import { madridNow, madridOffset, addDays, hhmm, durationStr, ymdStr } from "./time.ts";

export class InputError extends Error {}

const CO2 = { train: 0.004, car: 0.099, bus: 0.048, metro: 0.002 };
const PAGE = 8;

interface End { kind: "station" | "place"; label: string; lat: number; lon: number; station?: Station; access: Access[] }

const fmtKg = (x: number) => (x < 0.1 ? "<0,1 kg" : `${x.toLocaleString("es-ES", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} kg`);
const r1 = (x: number) => Math.round(x * 10) / 10;

function localEpoch(date: number, min: number): number {
  const y = Math.floor(date / 10000), m = Math.floor(date / 100) % 100, d = date % 100;
  const naive = Date.UTC(y, m - 1, d, 0, min);
  const off = madridOffset(naive - 3600_000);
  return Math.round((naive - off * 60_000) / 1000);
}
function epochToMin(date: number, epoch: number): number {
  return Math.round((epoch - localEpoch(date, 0)) / 60);
}

export function parseDateParam(s: string | null): number {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new InputError("Fecha no válida: usa el formato AAAA-MM-DD.");
  const d = Number(s.replaceAll("-", ""));
  const m = Math.floor(d / 100) % 100, day = d % 100;
  if (m < 1 || m > 12 || day < 1 || day > 31) throw new InputError("Fecha no válida.");
  const today = madridNow().date;
  const min = Math.max(today, dateWindow.start + 1);
  if (d < min) throw new InputError(`La fecha ya ha pasado. Elige entre el ${ymdStr(min)} y el ${ymdStr(dateWindow.end)}.`);
  if (d > dateWindow.end) throw new InputError(`Solo hay horarios hasta el ${ymdStr(dateWindow.end)}.`);
  return d;
}
function parseTimeParam(s: string | null): number | null {
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new InputError("Hora no válida: usa el formato HH:MM.");
  return +m[1] * 60 + +m[2];
}

async function resolve(id: string | null, dir: "access" | "egress", date: number, when: number, session?: string): Promise<End> {
  if (!id) throw new InputError(dir === "access" ? "Falta el origen." : "Falta el destino.");
  if (id.startsWith("station:")) {
    const st = stationById.get(id.slice(8));
    if (!st) throw new InputError("Estación no encontrada.");
    // the station plus the stations of the same complex (walks measured with Google)
    const access: Access[] = [{ stop: st.idx, min: 0, mode: "WALK", km: 0, rawMin: 0 }];
    for (const w of walks.get(st.idx) ?? []) if (w.min <= 15) access.push({ stop: w.to, min: w.min, mode: "WALK", km: km(st, stations[w.to]), rawMin: w.min });
    return { kind: "station", label: st.name, lat: st.lat, lon: st.lon, station: st, access };
  }
  if (id.startsWith("place:")) {
    if (!hasMaps()) throw new InputError("Las direcciones no están disponibles ahora mismo. Elige una estación.");
    let p: Point;
    try { p = await place(id.slice(6), session); } catch { throw new InputError("Dirección no válida o no encontrada."); }
    const cands = candidates(p);
    if (!cands.length) throw new InputError(`No hay estaciones a menos de 30 km de «${p.label}».`);
    const access = await accessTimes(p, cands, dir, localEpoch(date, when), date === madridNow().date);
    if (!access.length) throw new InputError(`No encontramos cómo llegar desde «${p.label}» a una estación.`);
    return { kind: "place", label: p.label, lat: p.lat, lon: p.lon, access };
  }
  throw new InputError("Origen o destino no válido: elige una opción de la lista.");
}

export async function search(q: URLSearchParams) {
  const date = parseDateParam(q.get("date"));
  const time = parseTimeParam(q.get("time"));
  const accessible = q.get("accessible") === "1";
  const session = q.get("session") ?? undefined;
  const now = madridNow();
  const isToday = date === now.date;
  const t0 = time ?? (isToday ? now.minutes : 0);
  if (q.get("from") && q.get("from") === q.get("to")) throw new InputError("El origen y el destino son el mismo.");
  const [from, to] = await Promise.all([resolve(q.get("from"), "access", date, t0, session), resolve(q.get("to"), "egress", date, t0 + 180, session)]);

  let snap: Snapshot | null = null, rtError: string | null = null;
  try { snap = await snapshot(); } catch (e) { rtError = "Tiempo real no disponible"; }
  const nowMin = isToday ? now.minutes : -1e6;
  const tt = isToday && snap ? timetable(date, adjuster(snap, nowMin), String(snap.at)) : timetable(date);

  const sources: Endpoint[] = from.access.map((a) => ({ stop: a.stop, min: a.min }));
  const targets: Endpoint[] = to.access.map((a) => ({ stop: a.stop, min: a.min }));
  const tEnd = Math.max(t0 + 180, 1440 + 30);
  const t1 = performance.now();
  let plans = plan(tt, sources, targets, t0, tEnd, { accessible });
  const planMs = Math.round(performance.now() - t1);

  // discard detours and transfers that fall right next to the origin / destination
  const direct = km(from, to);
  plans = plans.filter((p) => {
    const rides = p.legs.filter((l) => l.kind === "ride") as Extract<Plan["legs"][number], { kind: "ride" }>[];
    let trainKm = 0;
    for (const r of rides) for (let i = r.from; i < r.to; i++) trainKm += km(stations[r.inst.trip.stops[i]], stations[r.inst.trip.stops[i + 1]]);
    if (trainKm > 1.5 * direct + 40) return false;
    if (rides.length > 1) {
      const b0 = stations[rides[0].inst.trip.stops[rides[0].from]];
      for (const r of rides.slice(0, -1)) if (km(stations[r.inst.trip.stops[r.to]], b0) < 1.5) return false;
      const last = rides[rides.length - 1], end = stations[last.inst.trip.stops[last.to]];
      if (km(stations[last.inst.trip.stops[last.from]], end) < 1.5) return false;
    }
    return true;
  });
  // door departure for station searches = first train
  const page = plans.slice(0, PAGE);
  const nextP = plans[PAGE];
  const nextDoor = nextP ? doorDep(nextP, from) : null;

  const [car, built] = await Promise.all([
    hasMaps() ? drive(from, to) : Promise.resolve(null),
    Promise.all(page.map((p, i) => buildJourney(p, i, { from, to, date, snap, isToday, nowMin }))),
  ]);
  const journeys = built.filter((j): j is NonNullable<typeof j> => !!j);
  const carOut = car && car.km > 0 ? { minutes: car.min, km: car.km, co2kg: r1(car.km * CO2.car), text: `${durationStr(car.min)} · ${car.km} km · ${fmtKg(car.km * CO2.car).replace(" kg", " kg CO₂")}` } : null;
  for (const j of journeys) if (carOut) { j.carCo2kg = carOut.co2kg; j.co2SavedPct = Math.max(0, Math.round((1 - j.co2kg / carOut.co2kg) * 100)); }

  const today = todayComparison(from, to, date, tt, t0, tEnd, plans.length);
  return {
    query: {
      from: { label: from.label, kind: from.kind, lat: from.lat, lon: from.lon }, to: { label: to.label, kind: to.kind, lat: to.lat, lon: to.lon },
      date: ymdStr(date), time: time != null ? hhmm(time) : null, isToday, accessible,
    },
    car: carOut, today,
    realtime: { used: isToday && !!snap, at: snap?.atText ?? null, stale: snap?.stale ?? false, error: rtError ?? snap?.error ?? null },
    nextTime: nextDoor != null && nextDoor < 1440 ? hhmm(nextDoor) : null,
    journeys: journeys.sort((a, b) => a._dep - b._dep).map(({ _dep, ...j }) => j),
    message: journeys.length ? null : accessible
      ? "No hay viajes con todas las estaciones y trenes marcados como accesibles este día. Prueba sin el filtro «Solo accesibles»."
      : time != null || isToday
      ? `No hay trenes que te lleven a partir de las ${hhmm(t0)} este día. Prueba otra hora u otra fecha.`
      : "No hay trenes que te lleven este día. Prueba otra fecha.",
    debug: { planMs, plans: plans.length },
  };
}

function doorDep(p: Plan, from: End): number {
  const first = p.legs.find((l) => l.kind === "ride") as Extract<Plan["legs"][number], { kind: "ride" }>;
  if (from.kind === "station") return first.inst.dep[first.from] - p.source.min;
  return p.dep;
}

function todayComparison(from: End, to: End, date: number, tt: ReturnType<typeof timetable>, t0: number, tEnd: number, ours: number) {
  if (from.kind !== "station" || to.kind !== "station") return { kind: "none", count: null, text: null };
  const isGT = from.station!.id === "69110" && ["65400", "65402"].includes(to.station!.id);
  if (isGT && date === 20261214) return { kind: "real", count: 0, text: `Hoy en la web de venta: «sin conexión disponible» (consulta real del 13/12). Aquí: ${ours} opciones.` };
  const n = plan(tt, [{ stop: from.station!.idx, min: 0 }], [{ stop: to.station!.idx, min: 0 }], t0, tEnd, { skip: (i) => i.trip.net === 0 }).length;
  return { kind: "simulated", count: n, text: `Sin Cercanías saldrían ${n} ${n === 1 ? "viaje" : "viajes"} (simulación de la venta actual). Aquí: ${ours}.` };
}

interface Ctx { from: End; to: End; date: number; snap: Snapshot | null; isToday: boolean; nowMin: number }

async function buildJourney(p: Plan, n: number, c: Ctx) {
  const { from, to, date } = c;
  const dateOf = (min: number) => ymdStr(addDays(date, Math.floor(min / 1440)));
  const rides = p.legs.filter((l) => l.kind === "ride") as Extract<Plan["legs"][number], { kind: "ride" }>[];
  const first = rides[0], last = rides[rides.length - 1];
  const firstStation = stations[first.inst.trip.stops[first.from]], lastStation = stations[last.inst.trip.stops[last.to]];
  const legs: any[] = [];
  let totalKm = 0, co2 = 0;

  // ---- access
  const acc = from.access.find((a) => a.stop === p.source.stop)!;
  const trainDep0 = first.inst.dep[first.from];
  let doorDep = from.kind === "station" ? trainDep0 - acc.min : trainDep0 - first.margin - acc.min;
  if (from.kind === "place" || acc.stop !== from.station?.idx) {
    const leg = await accessLeg("access", acc, from, firstStation, trainDep0 - (from.kind === "place" ? first.margin : 0), date);
    if (leg?._bad) return null;
    if (leg) { doorDep = leg._depMin; delete leg._depMin; delete leg._arrMin; delete leg._bad; legs.push(leg); totalKm += leg.km; co2 += leg.co2kg; }
  }
  // ---- rides, walks and transfers
  const fareLegs: FareLeg[] = [];
  let prevArr = -1, prevStation: Station | null = null, prevRide: typeof first | null = null, walkMin = 0, walkFrom: Station | null = null;
  const statusBits: { kind: "risk" | "delayed"; text: string }[] = [];
  for (const l of p.legs) {
    if (l.kind === "walk") { walkMin += l.min; walkFrom ??= stations[l.from]; continue; }
    const inst = l.inst, trip = inst.trip, r = trip.route;
    const fromSt = stations[trip.stops[l.from]], toSt = stations[trip.stops[l.to]];
    if (prevRide && prevStation) {
      const avail = inst.dep[l.from] - prevArr;
      const need = l.margin + walkMin;
      const incomingDelay = prevRide.inst.delayMin;
      const risk = incomingDelay >= 3 && avail - need < 5;
      if (risk) statusBits.push({ kind: "risk", text: `Transbordo en peligro en ${prevStation.name}` });
      legs.push({
        kind: "transfer", station: prevStation.name, toStation: fromSt.name, walkMin, availableMin: avail, minRequiredMin: need, risk,
        text: walkMin ? `Andar ${walkMin} min hasta ${fromSt.name} · ${avail} min para cambiar` : `${avail} min para cambiar`,
      });
    }
    walkMin = 0; walkFrom = null;
    let legKm = 0;
    for (let i = l.from; i < l.to; i++) legKm += km(stations[trip.stops[i]], stations[trip.stops[i + 1]]);
    legKm = Math.round(legKm);
    const legCo2 = legKm * (r.isBus ? CO2.bus : CO2.train);
    totalKm += legKm; co2 += legCo2;
    const label = trip.net === 0 ? `${r.product} ${r.short} · ${trip.train}` : `${r.product} ${trip.train}`;
    const live = liveInfo(inst, l.from, l.to, c);
    if (inst.delayMin >= 3 && inst.delayFrom <= l.to) statusBits.push({ kind: "delayed", text: `${trip.net === 0 ? `${r.product} ${r.short}` : r.product} ${trip.train} +${inst.delayMin} min` });
    const alerts = c.snap && c.isToday ? [fromSt, toSt].flatMap((s) => stationAlerts(c.snap!, s).map((a) => ({ station: s.name, kind: a.kind, text: `Aviso de hoy: ${a.text}` }))) : [];
    const accBroken = new Set(c.snap && c.isToday ? [fromSt, toSt].filter((s) => stationAlerts(c.snap!, s).some((a) => a.kind === "accesibilidad")).map((s) => s.id) : []);
    const idx = fareLegs.length;
    fareLegs.push({ idx, family: r.fareFamily, product: r.product, label: trip.net === 0 ? `${r.product} ${r.short}` : `${r.product} ${trip.train} ${fromSt.name} → ${toSt.name}`, km: legKm, train: trip.train, date: dateOf(inst.dep[l.from]), dep: inst.dep[l.from], arr: inst.arr[l.to], nucleo: r.nucleo, combinadoOk: r.combinado });
    legs.push({
      kind: "train", product: r.isBus ? "Autobús" : r.product, line: trip.net === 0 ? r.short : null, color: r.color,
      train: trip.train, label: r.isBus ? `Bus sustitutorio ${r.short} · ${trip.train}` : label, isBus: r.isBus, nucleo: r.nucleo,
      headsign: stations[trip.stops[trip.stops.length - 1]].name,
      from: { id: fromSt.id, name: fromSt.name, platform: live.platform, accessible: fromSt.wheelchair && !accBroken.has(fromSt.id) },
      to: { id: toSt.id, name: toSt.name, platform: null, accessible: toSt.wheelchair && !accBroken.has(toSt.id) },
      dep: hhmm(inst.dep[l.from]), arr: hhmm(inst.arr[l.to]), depSched: hhmm(inst.sDep[l.from]), arrSched: hhmm(inst.sArr[l.to]),
      depDate: dateOf(inst.dep[l.from]), arrDate: dateOf(inst.arr[l.to]),
      delayMin: inst.delayFrom >= 0 && inst.delayFrom <= l.to ? inst.delayMin : 0, canceled: false,
      minutes: inst.arr[l.to] - inst.dep[l.from], km: legKm, co2kg: r1(legCo2),
      stops: trip.stops.slice(l.from + 1, l.to).map((s, k) => ({ name: stations[s].name, time: hhmm(inst.dep[l.from + 1 + k]), skipped: inst.pd[l.from + 1 + k] === 3 })),
      accessible: inst.accessible, live: live.live, alerts, fareFamily: r.fareFamily, combinado: false, _fareIdx: idx,
      _punct: r.network === "avldmd" ? punctuality(r.product, `${r.product} ${trip.train}`, inst.delayFrom >= 0 && inst.delayFrom <= l.to ? inst.delayMin * 60 : null) : null,
    });
    prevArr = inst.arr[l.to]; prevStation = toSt; prevRide = l;
  }
  // ---- egress
  const egr = to.access.find((a) => a.stop === p.target.stop)!;
  const trainArrN = last.inst.arr[last.to];
  let doorArr = trainArrN + egr.min;
  if (to.kind === "place" || egr.stop !== to.station?.idx) {
    const leg = await accessLeg("egress", egr, to, lastStation, trainArrN, date);
    if (leg?._bad) return null;
    if (leg) { doorArr = leg._arrMin; delete leg._depMin; delete leg._arrMin; delete leg._bad; legs.push(leg); totalKm += leg.km; co2 += leg.co2kg; }
  }

  const [bkFirst, bkLast] = await Promise.all([nearestBike(firstStation), nearestBike(lastStation)]);
  const priced = priceJourney(fareLegs);
  for (const lg of legs) if (lg.kind === "train") { lg.combinado = priced.combinadoLegs.has(lg._fareIdx); delete lg._fareIdx; }
  const punct = legs.filter((l) => l._punct).map((l) => l._punct as string);
  for (const lg of legs) delete lg._punct;
  const trainLegs = legs.filter((l) => l.kind === "train");
  const accessibleAll = trainLegs.every((l) => l.accessible && l.from.accessible && l.to.accessible);
  const risk = statusBits.find((s) => s.kind === "risk"), delayed = statusBits.find((s) => s.kind === "delayed");
  const anyLive = trainLegs.some((l) => l.live);
  const hasCer = trainLegs.some((l) => l.fareFamily === "CERCANIAS"), hasLD = trainLegs.some((l) => l.fareFamily !== "CERCANIAS");
  const cerTrips = new Set(trainLegs.filter((l) => l.fareFamily === "CERCANIAS").map((l) => l.nucleo)).size;
  return {
    id: `j${n + 1}-${doorDep}`, _dep: doorDep,
    dep: hhmm(doorDep), arr: hhmm(doorArr), depDate: dateOf(doorDep), arrDate: dateOf(doorArr),
    durationMin: doorArr - doorDep, durationText: durationStr(doorArr - doorDep),
    trains: trainLegs.length, transfers: trainLegs.length - 1, hasBus: trainLegs.some((l) => l.isBus), accessible: accessibleAll,
    status: risk ? "risk" : delayed ? "delayed" : c.isToday ? "ok" : "scheduled",
    statusText: risk?.text ?? delayed?.text ?? (c.isToday ? (anyLive ? "En hora" : "Según horario") : "Horario programado"),
    bookable: true,
    km: Math.round(totalKm), co2kg: r1(co2), co2Text: fmtKg(co2), carCo2kg: null as number | null, co2SavedPct: null as number | null,
    priceFrom: Math.min(...priced.fares.map((f) => f.total)),
    combinado: { applies: priced.combinadoLegs.size > 0, text: priced.combinadoText },
    todayText: hasCer && hasLD && priced.combinadoLegs.size
      ? `Hoy: el Cercanías no sale en el buscador de larga distancia; tendrías que buscarlo tú y sacar aparte ${cerTrips > 1 ? `${cerTrips} billetes con el código del Combinado` : "el billete con el código del Combinado"}. Aquí va todo en un billete.`
      : hasCer && hasLD
      ? `Hoy: el Cercanías no sale en el buscador de larga distancia; ${cerTrips > 1 ? `buscas y pagas ${cerTrips} billetes de Cercanías aparte` : "lo buscas y pagas aparte"}. Aquí va todo en un billete.`
      : hasCer ? "Hoy: el Cercanías se compra aparte, en su propia app o en la estación." : "Hoy: este viaje ya se vende igual.",
    fares: priced.fares, punctuality: punct, legs,
    bikesAtStations: { first: bkFirst, last: bkLast },
  };
}

async function accessLeg(dir: "access" | "egress", a: Access, end: End, st: Station, trainMin: number, date: number) {
  const door = { lat: end.lat, lon: end.lon };
  const o = dir === "access" ? door : st, d = dir === "access" ? st : door;
  let minutes = a.mode === "DRIVE" ? a.rawMin : a.min, lines: string[] = [], kinds: string[] = [];
  let depMin: number, arrMin: number;
  if (a.mode === "TRANSIT") {
    const t = await transitRoute(o, d, dir === "access" ? { arrivalTime: localEpoch(date, trainMin) } : { departureTime: localEpoch(date, trainMin) });
    if (t) {
      // at that hour public transport is much slower (night), or Google needs a train (trains are ours): drop
      if (t.min > a.min + 15 || t.kinds.includes("Tren")) return { _bad: true } as any;
      lines = t.lines; kinds = t.kinds; minutes = t.min;
    }
  }
  if (dir === "access") { arrMin = trainMin - (a.mode === "DRIVE" ? 5 : 0); depMin = arrMin - minutes; }
  else { depMin = trainMin; arrMin = depMin + minutes + (a.mode === "DRIVE" ? 5 : 0); }
  if (a.mode === "WALK" && end.kind === "station") minutes = a.min;
  const factor = a.mode === "WALK" ? 0 : a.mode === "DRIVE" ? CO2.car : kinds.length && kinds.every((k) => k === "Metro" || k === "Tranvía" || k === "Tren") ? CO2.metro : CO2.bus;
  const kmv = r1(a.km);
  const bikeOut = (b: any) => b ? { system: b.system, pickup: b.pickup, dropoff: b.dropoff, rideMin: b.rideMin, live: b.live, at: b.at, minutes: b.minutes } : null;
  if (a.mode === "BIKE") {
    const b = a.bike!;
    return {
      kind: dir, mode: "BIKE" as Mode, from: dir === "access" ? end.label : st.name, to: dir === "access" ? st.name : end.label,
      dep: hhmm(depMin), arr: hhmm(arrMin), minutes, km: kmv, lines: [], co2kg: 0,
      text: `${b.system} · ${b.rideMin} min en bici (+${b.pickup.walkMin + b.dropoff.walkMin} min andando)`,
      mapsUrl: mapsUrl(o, d, "BIKE"), bike: bikeOut(b), bikeAlt: null, _depMin: depMin, _arrMin: arrMin, _bad: false,
    };
  }
  const text = a.mode === "WALK" ? `${minutes} min andando`
    : a.mode === "DRIVE" ? `En coche o taxi · ${a.rawMin} min (+5 min para aparcar)`
      : `${lines.length ? lines.join(" + ") : "Transporte público"} · ${minutes} min`;
  return {
    kind: dir, mode: a.mode as Mode, from: dir === "access" ? end.label : st.name, to: dir === "access" ? st.name : end.label,
    dep: hhmm(depMin), arr: hhmm(arrMin), minutes, km: kmv, lines, text, mapsUrl: mapsUrl(o, d, a.mode), co2kg: r1(kmv * factor),
    bike: null, bikeAlt: a.bike && minutes >= 10 ? bikeOut(a.bike) : null,
    _depMin: depMin, _arrMin: arrMin, _bad: false,
  };
}

function liveInfo(inst: Inst, from: number, _to: number, c: Ctx): { live: any; platform: string | null } {
  if (!c.isToday || !c.snap) return { live: null, platform: null };
  const trip = inst.trip, s = c.snap;
  const name = (id: string | null) => (id ? stationById.get(id)?.name ?? id : "");
  const delay = inst.delayMin ? `+${inst.delayMin} min` : "en hora";
  const fromId = stations[trip.stops[from]].id;
  if (trip.net === 0) {
    const vp = s.vp.get(trip.rtKey);
    if (!vp) return { live: notStarted(inst, from, c, s), platform: null };
    const at = trip.stops.indexOf(stationById.get(vp.stopId ?? "")?.idx ?? -2);
    const where = at === 0 && vp.status !== "IN_TRANSIT_TO" ? `En ${name(vp.stopId)}, a punto de salir` : vp.status === "STOPPED_AT" ? `Detenido en ${name(vp.stopId)}` : vp.status === "INCOMING_AT" ? `Llegando a ${name(vp.stopId)}` : `Próxima parada: ${name(vp.stopId)}`;
    const pass = at >= 0 && at < from ? ` · sale de ${stations[trip.stops[from]].name} a las ${hhmm(inst.dep[from])}` : "";
    return { live: { state: vp.status === "STOPPED_AT" ? "at_station" : "running", text: `${where}, ${delay}${pass} (${s.atText.slice(0, 5)})` }, platform: vp.stopId === fromId ? vp.platform : null };
  }
  const f = s.fleet.get(String(Number(trip.train)));
  if (!f) return { live: notStarted(inst, from, c, s), platform: null };
  const where = f.prev && f.next ? `Entre ${name(f.prev)} y ${name(f.next)}` : f.next ? `Próxima parada: ${name(f.next)}` : "En circulación";
  const nextAt = trip.stops.indexOf(stationById.get(f.next ?? "")?.idx ?? -2);
  if (nextAt >= 0 && nextAt <= from) return { live: { state: "running", text: `${where}, ${delay} · sale de ${stations[trip.stops[from]].name} a las ${hhmm(inst.dep[from])} (${s.atText.slice(0, 5)})` }, platform: null };
  return { live: { state: "running", text: `${where}, ${delay} (${s.atText.slice(0, 5)})` }, platform: null };
}

function notStarted(inst: Inst, from: number, c: Ctx, s: Snapshot) {
  const dep0 = inst.dep[0];
  if (dep0 <= c.nowMin || dep0 - c.nowMin > 90) return null;
  return { state: "not_started", text: `Aún no ha empezado su recorrido; sin incidencias por ahora (${s.atText.slice(0, 5)})` };
}

export function meta() {
  const now = madridNow();
  return {
    name: "Enlaza", today: ymdStr(now.date), now: hhmm(now.minutes),
    dateMin: ymdStr(Math.max(now.date, dateWindow.start + 1)), dateMax: ymdStr(dateWindow.end), builtAt: META.built_at, maps: hasMaps(),
    examples: [] as any[],
  };
}
export { epochToMin };
