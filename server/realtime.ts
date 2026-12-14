// Renfe real-time feeds (data.renfe.com, CC BY 4.0): 20 s cache, 1 retry, last good snapshot on failure.
import { stations, stationById, norm, type Trip, type Station } from "./data.ts";
import type { Adjust, Adjuster } from "./engine.ts";

const FEEDS = {
  cerTU: "https://gtfsrt.renfe.com/trip_updates.json",
  cerVP: "https://gtfsrt.renfe.com/vehicle_positions.json",
  cerAL: "https://gtfsrt.renfe.com/alerts.json",
  ldTU: "https://gtfsrt.renfe.com/trip_updates_LD.json",
  ldFleet: "https://tiempo-real.largorecorrido.renfe.com/renfe-visor/flotaLD.json",
} as const;
type FeedKey = keyof typeof FEEDS;
const TTL = 20_000;
const memo = new Map<FeedKey, { data: any; at: number }>();

async function feed(key: FeedKey): Promise<{ data: any; at: number; stale: boolean }> {
  const cur = memo.get(key);
  if (cur && Date.now() - cur.at < TTL) return { ...cur, stale: false };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(FEEDS[key], { signal: ctl.signal, cf: { cacheTtl: 15, cacheEverything: true } } as RequestInit).finally(() => clearTimeout(tm));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const snap = { data: await r.json(), at: Date.now() };
      memo.set(key, snap);
      return { ...snap, stale: false };
    } catch (e) {
      if (attempt === 1) { if (cur) return { ...cur, stale: true }; throw e; }
    }
  }
  throw new Error("unreachable");
}

export interface CerRT { delaySec: number; stopId: string | null; canceled: boolean; skipped: Set<string>; accessible?: boolean }
export interface VP { lat?: number; lon?: number; status: string; stopId: string | null; platform: string | null }
export interface Fleet { delayMin: number; next: string | null; prev: string | null; accessible?: boolean; eta: string | null }
export type AlertKind = "accesibilidad" | "incidencia" | "retraso" | "cancelacion" | "bus" | "info";
export interface Alert { id: string; kind: AlertKind; text: string; lines: string[]; nucleos: string[]; stops: string[]; mentions: Set<number> }

export interface Snapshot {
  at: number; atText: string; stale: boolean; error: string | null;
  cer: Map<string, CerRT>; vp: Map<string, VP>; ld: Map<string, CerRT>; fleet: Map<string, Fleet>;
  canceledTrains: Set<string>; alerts: Alert[];
}

const num = (s: string) => String(Number(s));
const clock = (ms: number) => new Date(ms).toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", second: "2-digit" });

let last: { key: string; snap: Snapshot } | null = null;

export async function snapshot(): Promise<Snapshot> {
  const res = await Promise.allSettled((Object.keys(FEEDS) as FeedKey[]).map((k) => feed(k)));
  const get = (i: number) => (res[i].status === "fulfilled" ? (res[i] as PromiseFulfilledResult<any>).value : null);
  const [cerTU, cerVP, cerAL, ldTU, ldFleet] = [0, 1, 2, 3, 4].map(get);
  const errors = res.filter((r) => r.status === "rejected").length;
  const key = [cerTU, cerVP, cerAL, ldTU, ldFleet].map((f) => f?.at ?? 0).join("|");
  if (last?.key === key) return last.snap;
  const at = Math.max(...[cerTU, cerVP, ldTU, ldFleet].map((f) => f?.at ?? 0));
  const snap: Snapshot = {
    at, atText: at ? clock(at) : "", stale: [cerTU, cerVP, ldTU, ldFleet].some((f) => f?.stale), error: errors === 5 ? "Tiempo real no disponible" : null,
    cer: new Map(), vp: new Map(), ld: new Map(), fleet: new Map(), canceledTrains: new Set(), alerts: [],
  };
  const tu = (e: any, into: Map<string, CerRT>, keyOf: (id: string) => string | null) => {
    const u = e.tripUpdate; if (!u) return;
    const id: string = u.trip?.tripId ?? ""; const k = keyOf(id); if (!k) return;
    const prev = into.get(k);
    const canceled = u.trip.scheduleRelationship === "CANCELED";
    const stus: any[] = u.stopTimeUpdate ?? [];
    const next = stus.find((s) => s.scheduleRelationship !== "SKIPPED");
    const skipped = new Set<string>(stus.filter((s) => s.scheduleRelationship === "SKIPPED").map((s) => String(s.stopId).trim()));
    const wa = u.vehicle?.wheelchairAccessible;
    const rec: CerRT = {
      delaySec: Number(u.delay ?? next?.arrival?.delay ?? next?.departure?.delay ?? 0) || 0,
      stopId: next?.stopId ? String(next.stopId).trim() : null, canceled, skipped,
      accessible: wa === "WHEELCHAIR_ACCESSIBLE" ? true : wa === "WHEELCHAIR_INACCESSIBLE" ? false : undefined,
    };
    if (prev) { // same trip twice (SCHEDULED with SKIPPED stops + CANCELED): merge
      prev.canceled ||= rec.canceled; for (const s of rec.skipped) prev.skipped.add(s);
      if (!prev.stopId) { prev.stopId = rec.stopId; prev.delaySec = rec.delaySec; }
    } else into.set(k, rec);
  };
  for (const e of cerTU?.data?.entity ?? []) {
    tu(e, snap.cer, (id) => (id.startsWith("SPECIAL_") ? null : id.slice(5)));
    if (e.tripUpdate?.trip?.scheduleRelationship === "CANCELED") { const m = /^\w{5}(\d{5})/.exec(e.tripUpdate.trip.tripId); if (m) snap.canceledTrains.add(num(m[1])); }
  }
  for (const e of ldTU?.data?.entity ?? []) {
    tu(e, snap.ld, (id) => (id.startsWith("SPECIAL_") ? null : id));
    if (e.tripUpdate?.trip?.scheduleRelationship === "CANCELED") snap.canceledTrains.add(num(String(e.tripUpdate.trip.tripId).replace("SPECIAL_", "").slice(0, 5)));
  }
  for (const e of cerVP?.data?.entity ?? []) {
    const v = e.vehicle; const id: string = v?.trip?.tripId ?? ""; if (!id || id.startsWith("SPECIAL_")) continue;
    snap.vp.set(id.slice(5), {
      lat: v.position?.latitude, lon: v.position?.longitude, status: v.currentStatus ?? "",
      stopId: v.stopId ? String(v.stopId).trim() : null, platform: /PLATF\.\((\w+)\)/.exec(v.vehicle?.label ?? "")?.[1] ?? null,
    });
  }
  for (const f of ldFleet?.data?.trenes ?? []) {
    snap.fleet.set(num(f.codComercial), {
      delayMin: Number(f.ultRetraso) || 0, next: f.codEstSig ?? null, prev: f.codEstAnt ?? null,
      accessible: typeof f.accesible === "boolean" ? f.accesible : undefined, eta: f.horaLlegadaSigEst?.slice(11, 16) ?? null,
    });
  }
  for (const e of cerAL?.data?.entity ?? []) {
    const a = e.alert; if (!a) continue;
    const raw: string = a.descriptionText?.translation?.[0]?.text ?? "";
    const text = humanize(raw);
    const lines = new Set<string>(), nucleos = new Set<string>(), stops = new Set<string>();
    for (const ie of a.informedEntity ?? []) {
      if (ie.routeId) { lines.add(String(ie.routeId).replace(/^\d{2}T\d{4}/, "")); nucleos.add(String(ie.routeId).slice(0, 2)); }
      if (ie.stopId) stops.add(String(ie.stopId).trim());
    }
    snap.alerts.push({ id: e.id, kind: classify(text, e.id), text, lines: [...lines], nucleos: [...nucleos], stops: [...stops], mentions: mentionedStations(text) });
  }
  last = { key, snap };
  return snap;
}

/** "ASC 01, VIA 1 SENTIDO ATOCHA Nº 133167" → "Ascensor 1, vía 1, sentido Atocha"; drops hashtags and the Basque/Valencian half. */
export function humanize(raw: string): string {
  let t = raw.replace(/#\w+\s*/g, "").replace(/\s+/g, " ").trim();
  if (t.includes(" // ")) t = t.split(" // ").pop()!.trim();
  const cap = (s: string) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
  t = t.replace(/\bASC\.?\s*0*(\d+)/gi, "Ascensor $1").replace(/\bESC\.?\s*0*(\d+)/gi, "Escalera $1")
    .replace(/\bV[IÍ]A\s+(\d+)/gi, "vía $1")
    .replace(/\bSENTIDO\s+([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ\s.-]+?)(?=\s*(N[º°o]|,|\.|$))/g, (_m, s) => `sentido ${cap(s.trim())}`)
    .replace(/\s*N[º°]\s*\d{4,}/g, "");
  if (t === t.toUpperCase() && /[A-Z]{4}/.test(t)) t = t.charAt(0) + t.slice(1).toLowerCase();
  return t;
}

function classify(text: string, id: string): AlertKind {
  const t = text.toLowerCase();
  if (/ascensor|escalera|pmr|accesib|rampa/.test(t)) return "accesibilidad";
  if (id.startsWith("AUTOBUS_") || /autob[uú]s|por carretera/.test(t)) return "bus";
  if (/no circula|suprim|cancel|anulad/.test(t)) return "cancelacion";
  if (/interrump|suspend|aver[ií]a|obras|desv|cortad|incidencia/.test(t)) return "incidencia";
  if (/retraso|demora|minutos/.test(t)) return "retraso";
  return "info";
}

// Station name variants used to detect which stations an alert text talks about.
const GENERIC = new Set(["cercanias", "rodalies", "estacion", "estacio", "apeadero", "central", "norte", "sur", "centro", "puerto", "aeropuerto", "universidad", "madrid", "barcelona", "valencia", "sevilla", "malaga", "bilbao", "murcia", "alicante", "cadiz", "zaragoza", "santander", "asturias"]);
const variants: { idx: number; v: string[] }[] = stations.map((s) => {
  const out = new Set<string>([s.norm]);
  const parts = s.name.split(/\s*-\s*/).map(norm).filter(Boolean);
  for (const p of parts) out.add(p);
  if (parts.length > 1) out.add(parts.slice(1).join(" "));
  for (const p of [...out]) out.add(p.replace(/\b(cercanias|estacio del|estacion de|estacio de)\b/g, "").trim());
  return { idx: s.idx, v: [...out].filter((x) => x.length >= 4 && !GENERIC.has(x)) };
});
function mentionedStations(text: string): Set<number> {
  const t = " " + norm(text.replace(/sentido[^,.]*/gi, "")) + " ";
  const out = new Set<number>();
  for (const { idx, v } of variants) if (v.some((x) => t.includes(` ${x} `))) out.add(idx);
  return out;
}
const NUC_CODE: Record<string, string[]> = {
  Madrid: ["10"], Asturias: ["20"], Sevilla: ["30"], "Cádiz": ["31"], "Málaga": ["32"], Valencia: ["40"], "Murcia/Alicante": ["41"],
  Cartagena: ["45"], Ferrol: ["46"], "León": ["47"], "Rodalies de Catalunya": ["50", "51"], Bilbao: ["60"], "San Sebastián": ["61"], Santander: ["62"], Zaragoza: ["70"],
};

/** Alerts that apply to a station: the text names this station and no other station (Renfe sometimes tags the wrong stop). */
export function stationAlerts(snap: Snapshot, st: Station): Alert[] {
  const codes = new Set(st.nucleos.flatMap((n) => NUC_CODE[n] ?? []));
  return snap.alerts.filter((a) => {
    if (!a.mentions.has(st.idx)) return false;
    // ignore stations whose names are contained in ours (e.g. "Atocha" inside "Madrid-Atocha Cercanías")
    const others = [...a.mentions].filter((m) => m !== st.idx && !stations[m].norm.includes(st.norm) && !st.norm.includes(stations[m].norm) && !variants[m].v.every((x) => st.norm.includes(x)));
    if (others.length) return false;
    return !a.nucleos.length || a.nucleos.some((n) => codes.has(n)) || a.stops.includes(st.id);
  });
}

/** Live adjustments for trips running around `nowMin` (minutes since the search date's midnight). */
export function adjuster(snap: Snapshot, nowMin: number): Adjuster {
  return (trip: Trip, _date: number, off: number): Adjust | null => {
    const dep0 = trip.dep[0] + off, arrN = trip.arr[trip.arr.length - 1] + off;
    const trainNum = num(trip.train);
    const rt = trip.net === 0 ? snap.cer.get(trip.rtKey) : snap.ld.get(trip.rtKey);
    const fleet = trip.net === 1 ? snap.fleet.get(trainNum) : undefined;
    const out: Adjust = {};
    // cancellations: only for departures within the next 12 h (the Cercanías key has no date)
    if ((rt?.canceled || snap.canceledTrains.has(trainNum)) && dep0 - nowMin <= 720 && arrN >= nowMin - 30) out.canceled = true;
    // delays: only for the run happening now (90 min before departure to 3 h after arrival)
    const running = nowMin >= dep0 - 90 && nowMin <= arrN + 180;
    if (running && !out.canceled) {
      const delayMin = rt ? rt.delaySec / 60 : fleet ? fleet.delayMin : 0;
      const nextId = rt?.stopId ?? fleet?.next ?? null;
      let from = nextId ? trip.stops.indexOf(stationById.get(nextId)?.idx ?? -2) : -1;
      if (from < 0) { from = trip.dep.findIndex((d) => d + off >= nowMin); if (from < 0) from = trip.stops.length - 1; }
      if (delayMin > 0) { out.delayMin = Math.round(delayMin); out.fromIdx = from; }
      if (rt?.skipped.size) out.skipped = new Set(trip.stops.map((s, i) => (rt.skipped.has(stations[s].id) ? i : -1)).filter((i) => i >= 0));
      const acc = rt?.accessible ?? fleet?.accessible;
      if (acc !== undefined) out.accessible = acc;
      if (!rt && !fleet) return out.canceled ? out : null;
    }
    return out.canceled || out.delayMin || out.skipped || out.accessible !== undefined || running && (rt || fleet) ? out : null;
  };
}
