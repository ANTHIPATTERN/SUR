// Public bike-share (CityBikes API, ~77 Spanish systems: BiciMAD, Bicing, Valenbisi, Sevici…), live availability.
import { km } from "./data.ts";

interface Net { id: string; name: string; lat: number; lon: number }
export interface BikeStation { system: string; net: string; name: string; lat: number; lon: number; bikes: number; docks: number }
export interface BikeOption {
  system: string; pickup: { name: string; bikes: number; walkMin: number }; dropoff: { name: string; docks: number; walkMin: number };
  rideMin: number; minutes: number; rideKm: number; live: boolean; at: string;
}

let nets: { at: number; list: Net[] } | null = null;
const stationsCache = new Map<string, { at: number; list: BikeStation[] }>();
const API = "https://api.citybik.es/v2/networks";

async function getJson(url: string, ms = 3500): Promise<any> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, cf: { cacheTtl: 60, cacheEverything: true } } as RequestInit);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

const inflight = new Map<string, Promise<any>>();
function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  let p = inflight.get(key);
  if (!p) { p = f().finally(() => inflight.delete(key)); inflight.set(key, p); }
  return p;
}

function networks(): Promise<Net[]> { return once("nets", networksRaw); }
async function networksRaw(): Promise<Net[]> {
  if (nets && Date.now() - nets.at < 24 * 3600_000) return nets.list;
  try {
    const j = await getJson(`${API}?fields=id,name,location`, 5000);
    const list = (j.networks ?? []).filter((n: any) => n.location?.country === "ES")
      .map((n: any) => ({ id: n.id, name: n.name, lat: n.location.latitude, lon: n.location.longitude }));
    nets = { at: Date.now(), list };
  } catch { if (!nets) return []; }
  return nets!.list;
}

function stationsOf(n: Net): Promise<BikeStation[]> { return once(`st|${n.id}`, () => stationsRaw(n)); }
async function stationsRaw(n: Net): Promise<BikeStation[]> {
  const c = stationsCache.get(n.id);
  if (c && Date.now() - c.at < 60_000) return c.list;
  try {
    const j = await getJson(`${API}/${n.id}?fields=stations`);
    const list = (j.network?.stations ?? []).map((s: any) => ({
      system: n.name, net: n.id, name: cleanName(s.name), lat: s.latitude, lon: s.longitude,
      bikes: Number(s.free_bikes ?? 0), docks: Number(s.empty_slots ?? 0),
    }));
    stationsCache.set(n.id, { at: Date.now(), list });
    return list;
  } catch { return c?.list ?? []; }
}
function cleanName(raw: string): string {
  let s = String(raw ?? "").replace(/_/g, " ").replace(/^\s*[\dA-Z]{1,5}\s*[-–.]\s*(?=\S)/, "").replace(/\s+/g, " ").trim();
  if (s === s.toUpperCase()) s = s.toLowerCase().replace(/(^|[\s(\/-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase()).replace(/\b(De|Del|La|Las|Los|El|Y|Esq)\b/g, (w) => w.toLowerCase());
  // Algunos sistemas publican nombres sin tildes o con letras perdidas («Garca Lorca», «Estacion»).
  s = s.replace(/\bGarca\b/g, "García").replace(/\bEstacion\b/g, "Estación").replace(/\bJoaquin\b/g, "Joaquín");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Bike-share stations within `radiusM` of a point (all systems whose centre is < 25 km away). */
export async function bikesNear(p: { lat: number; lon: number }, radiusM = 400): Promise<(BikeStation & { distanceM: number })[]> {
  const near = (await networks()).filter((n) => km(p, n) < 25);
  const all = (await Promise.all(near.map(stationsOf))).flat();
  return all.map((s) => ({ ...s, distanceM: Math.round(km(p, s) * 1000) }))
    .filter((s) => s.distanceM <= radiusM).sort((a, b) => a.distanceM - b.distanceM);
}

const walkMin = (m: number) => Math.max(1, Math.round((m * 1.3) / 80));
const clock = () => new Date().toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });

/** Door ↔ station by public bike: pick up near `from` (with bikes), drop near `to` (with free docks), same system. */
export async function bikeOption(from: { lat: number; lon: number }, to: { lat: number; lon: number }, live: boolean): Promise<BikeOption | null> {
  const direct = km(from, to);
  if (direct < 0.8 || direct > 12) return null;
  const [a, b] = await Promise.all([bikesNear(from, 500), bikesNear(to, 450)]);
  for (const p of a.filter((s) => s.bikes >= 2).slice(0, 4)) {
    const d = b.find((s) => s.net === p.net && s.docks >= 2 && s.name !== p.name);
    if (!d) continue;
    const rideKm = km(p, d) * 1.3;
    const rideMin = Math.max(2, Math.round((rideKm / 14) * 60));
    const wa = walkMin(p.distanceM), wb = walkMin(d.distanceM);
    return {
      system: p.system, pickup: { name: p.name, bikes: p.bikes, walkMin: wa }, dropoff: { name: d.name, docks: d.docks, walkMin: wb },
      rideMin, rideKm: Math.round(rideKm * 10) / 10, minutes: wa + 1 + rideMin + 1 + wb, live, at: clock(),
    };
  }
  return null;
}

export async function nearestBike(p: { lat: number; lon: number }) {
  const near = await bikesNear(p, 400).catch(() => []);
  const s = near.find((x) => x.bikes > 0) ?? near[0];   // nearest one that has bikes
  return s ? { system: s.system, name: s.name, bikes: s.bikes, docks: s.docks, distanceM: s.distanceM } : null;
}
