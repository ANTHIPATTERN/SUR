// Google Maps Platform: Places (New) autocomplete/details, Routes matrix (door ↔ stations) and Routes TRANSIT/DRIVE.
import { stations, km, type Station } from "./data.ts";
import { bikeOption, type BikeOption } from "./bikes.ts";

let KEY = "";
export const setMapsKey = (k: string | undefined) => { KEY = (k ?? "").trim(); };
export const hasMaps = () => !!KEY;

export interface Point { lat: number; lon: number; label: string }
export type Mode = "WALK" | "TRANSIT" | "DRIVE" | "BIKE";
export interface Access { stop: number; min: number; mode: Mode; km: number; rawMin: number; bike?: BikeOption | null }

const cache = new Map<string, any>();
const remember = <T>(k: string, v: T): T => { if (cache.size > 2000) cache.clear(); cache.set(k, v); return v; };

async function g(url: string, body: any, mask: string, method = "POST"): Promise<any> {
  const r = await fetch(url, {
    method, headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY, "X-Goog-FieldMask": mask },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`Google ${r.status}: ${JSON.stringify(j)?.slice(0, 200)}`);
  return j;
}

export async function autocomplete(q: string, session?: string): Promise<{ id: string; label: string; sub: string; kind: "place" }[]> {
  if (!KEY || q.trim().length < 3) return [];
  const k = `ac|${q.toLowerCase()}`; if (cache.has(k)) return cache.get(k);
  const j = await g("https://places.googleapis.com/v1/places:autocomplete",
    { input: q, includedRegionCodes: ["es"], languageCode: "es", regionCode: "es", ...(session ? { sessionToken: session } : {}) },
    "suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat");
  const out = (j.suggestions ?? []).filter((s: any) => s.placePrediction).slice(0, 5).map((s: any) => ({
    id: `place:${s.placePrediction.placeId}`, label: s.placePrediction.structuredFormat?.mainText?.text ?? "",
    sub: s.placePrediction.structuredFormat?.secondaryText?.text ?? "", kind: "place" as const,
  }));
  return remember(k, out);
}

export async function place(placeId: string, session?: string): Promise<Point> {
  const k = `pl|${placeId}`; if (cache.has(k)) return cache.get(k);
  if (!KEY) throw new Error("Las direcciones no están disponibles (falta la clave de Google Maps).");
  const j = await g(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=es${session ? `&sessionToken=${encodeURIComponent(session)}` : ""}`,
    null, "location,displayName,formattedAddress,shortFormattedAddress", "GET");
  if (!j?.location) throw new Error("Dirección no encontrada.");
  const label = [j.displayName?.text, (j.shortFormattedAddress ?? j.formattedAddress ?? "").split(",").slice(-1)[0]?.trim()]
    .filter((x, i, a) => x && a.indexOf(x) === i).join(", ");
  return remember(k, { lat: j.location.latitude, lon: j.location.longitude, label: j.displayName?.text && j.formattedAddress ? shortAddr(j.displayName.text, j.formattedAddress) : label });
}
function shortAddr(name: string, addr: string): string {
  const town = addr.split(",").map((s) => s.trim()).find((p) => /^\d{5}\s/.test(p))?.replace(/^\d{5}\s+/, "");
  return town && !name.includes(town) ? `${name}, ${town}` : name;
}

/** Candidate stations for an address: the 4 nearest within 30 km and the nearest AVE/LD station within 60 km. */
export function candidates(p: { lat: number; lon: number }): Station[] {
  const withD = stations.map((s) => ({ s, d: km(p, s) })).sort((a, b) => a.d - b.d);
  const out = withD.filter((x) => x.d <= 30).slice(0, 4).map((x) => x.s);
  const ld = withD.find((x) => x.s.ld && x.d <= 60);
  if (ld && !out.includes(ld.s)) out.push(ld.s);
  return out;
}

// Trains are planned by us with Renfe's timetable; Google only plans the bus / metro / tram part.
const NON_RAIL = ["BUS", "SUBWAY", "LIGHT_RAIL"];
const ll = (p: { lat: number; lon: number }) => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lon } } } });
const secs = (d?: string) => (d ? parseInt(d) : NaN);

/** Door ↔ station minutes for each candidate with the walk / public transport / car rule. */
export async function accessTimes(door: Point, cands: Station[], dir: "access" | "egress", whenEpoch: number, live = false): Promise<Access[]> {
  const k = `mx|${dir}|${door.lat.toFixed(5)},${door.lon.toFixed(5)}|${cands.map((c) => c.id).join(",")}|${Math.round(whenEpoch / 1800)}`;
  if (cache.has(k)) return cache.get(k);
  const origins = dir === "access" ? [ll(door)] : cands.map(ll);
  const destinations = dir === "access" ? cands.map(ll) : [ll(door)];
  // The exact train is unknown here: typical durations (Google uses "now"); the exact line is fetched per journey later.
  const matrix = (mode: Mode) => g("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
    origins, destinations, travelMode: mode,
    ...(mode === "TRANSIT" ? { transitPreferences: { allowedTravelModes: NON_RAIL } } : {}),
  }, "originIndex,destinationIndex,duration,distanceMeters,condition").catch(() => []);
  const [w, t, d, bikes] = await Promise.all([matrix("WALK"), matrix("TRANSIT"), matrix("DRIVE"),
    Promise.all(cands.map((s) => (dir === "access" ? bikeOption(door, s, live) : bikeOption(s, door, live)).catch(() => null)))]);
  const idx = (r: any) => (dir === "access" ? r.destinationIndex : r.originIndex) ?? 0;
  const get = (rows: any[], i: number) => {
    const r = (Array.isArray(rows) ? rows : []).find((x) => idx(x) === i && x.condition === "ROUTE_EXISTS");
    return r ? { min: Math.ceil(secs(r.duration) / 60), km: (r.distanceMeters ?? 0) / 1000 } : null;
  };
  const out: Access[] = [];
  cands.forEach((s, i) => {
    const wk = get(w, i), tr = get(t, i), dr = get(d, i), bk = bikes[i];
    const straight = km(door, s);
    const trOk = tr && (!dr || tr.min <= dr.min + 25);
    if (wk && wk.min <= 20) out.push({ stop: s.idx, min: wk.min, mode: "WALK", km: wk.km, rawMin: wk.min, bike: bk && bk.minutes < wk.min - 3 ? bk : null });
    // public bike when it beats public transport (or there is none and it is close to the car)
    else if (bk && (trOk ? bk.minutes <= tr!.min - 10 : !dr || bk.minutes <= dr.min + 15)) out.push({ stop: s.idx, min: bk.minutes, mode: "BIKE", km: bk.rideKm, rawMin: bk.minutes, bike: bk });
    else if (trOk) out.push({ stop: s.idx, min: tr!.min, mode: "TRANSIT", km: tr!.km || straight, rawMin: tr!.min, bike: bk });
    else if (dr) out.push({ stop: s.idx, min: dr.min + 5, mode: "DRIVE", km: dr.km, rawMin: dr.min, bike: bk });
    else if (straight < 1.2) out.push({ stop: s.idx, min: Math.ceil(straight * 15) + 2, mode: "WALK", km: straight, rawMin: Math.ceil(straight * 15) + 2 });
  });
  // If the door is walkable to some station, only keep motorised access to the AVE/LD station.
  const walkable = out.some((a) => a.mode === "WALK");
  const final = walkable ? out.filter((a) => a.mode === "WALK" || (stations[a.stop].ld && (a.mode === "TRANSIT" || a.mode === "BIKE") && a.min <= 30)) : out;
  return remember(k, final);
}

const VEHICLE: Record<string, string> = { BUS: "Bus", INTERCITY_BUS: "Bus", TROLLEYBUS: "Bus", TRAM: "Tranvía", LIGHT_RAIL: "Tranvía", SUBWAY: "Metro", METRO_RAIL: "Metro", COMMUTER_TRAIN: "Tren", HEAVY_RAIL: "Tren", RAIL: "Tren", FERRY: "Ferry", CABLE_CAR: "Teleférico", FUNICULAR: "Funicular" };

/** The concrete transit lines for a door ↔ station leg at the train's time. */
export async function transitRoute(from: { lat: number; lon: number }, to: { lat: number; lon: number }, t: { arrivalTime?: number; departureTime?: number }):
  Promise<{ lines: string[]; min: number; dep?: number; arr?: number; kinds: string[] } | null> {
  const k = `tr|${from.lat.toFixed(5)},${from.lon.toFixed(5)}|${to.lat.toFixed(5)},${to.lon.toFixed(5)}|${t.arrivalTime ?? ""}|${t.departureTime ?? ""}`;
  if (cache.has(k)) return cache.get(k);
  if (!KEY) return null;
  const when = t.arrivalTime ?? t.departureTime ?? 0;
  if (when * 1000 < Date.now() - 6 * 86400_000) return null;
  try {
    const j = await g("https://routes.googleapis.com/directions/v2:computeRoutes", {
      origin: ll(from).waypoint, destination: ll(to).waypoint, travelMode: "TRANSIT", languageCode: "es", transitPreferences: { allowedTravelModes: NON_RAIL },
      ...(t.arrivalTime ? { arrivalTime: new Date(t.arrivalTime * 1000).toISOString() } : { departureTime: new Date((t.departureTime ?? 0) * 1000).toISOString() }),
    }, "routes.duration,routes.legs.steps.transitDetails.transitLine.nameShort,routes.legs.steps.transitDetails.transitLine.name,routes.legs.steps.transitDetails.transitLine.vehicle.type,routes.legs.steps.transitDetails.stopDetails.departureTime,routes.legs.steps.transitDetails.stopDetails.arrivalTime");
    const r = j.routes?.[0]; if (!r) return remember(k, null);
    const steps = (r.legs ?? []).flatMap((l: any) => l.steps ?? []).filter((s: any) => s.transitDetails);
    const lines = steps.map((s: any) => {
      const tl = s.transitDetails.transitLine ?? {}; const v = VEHICLE[tl.vehicle?.type] ?? "Línea";
      return `${v} ${tl.nameShort ?? tl.name ?? ""}`.trim();
    });
    const kinds = steps.map((s: any) => VEHICLE[s.transitDetails.transitLine?.vehicle?.type] ?? "Bus");
    const dep = steps[0]?.transitDetails.stopDetails?.departureTime, arr = steps.at(-1)?.transitDetails.stopDetails?.arrivalTime;
    return remember(k, { lines, kinds, min: Math.ceil(secs(r.duration) / 60), dep: dep ? Date.parse(dep) / 1000 : undefined, arr: arr ? Date.parse(arr) / 1000 : undefined });
  } catch { return remember(k, null); }
}

export async function drive(from: { lat: number; lon: number }, to: { lat: number; lon: number }): Promise<{ min: number; km: number } | null> {
  const k = `dr|${from.lat.toFixed(4)},${from.lon.toFixed(4)}|${to.lat.toFixed(4)},${to.lon.toFixed(4)}`;
  if (cache.has(k)) return cache.get(k);
  if (!KEY) return null;
  try {
    const j = await g("https://routes.googleapis.com/directions/v2:computeRoutes",
      { origin: ll(from).waypoint, destination: ll(to).waypoint, travelMode: "DRIVE" }, "routes.duration,routes.distanceMeters");
    const r = j.routes?.[0];
    return remember(k, r ? { min: Math.round(secs(r.duration) / 60), km: Math.round((r.distanceMeters ?? 0) / 1000) } : null);
  } catch { return remember(k, null); }
}

export function mapsUrl(from: { lat: number; lon: number }, to: { lat: number; lon: number }, mode: Mode): string {
  const tm = mode === "WALK" ? "walking" : mode === "DRIVE" ? "driving" : mode === "BIKE" ? "bicycling" : "transit";
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lon}&destination=${to.lat},${to.lon}&travelmode=${tm}`;
}
