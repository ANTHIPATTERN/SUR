// Loads the merged Renfe GTFS (Cercanías + AV/LD/MD) exported by scripts/export-json.ts into memory.
// Source: Renfe Data (data.renfe.com), CC BY 4.0.
import RAW from "../data/gtfs.json" with { type: "json" };

export interface Station {
  idx: number; id: string; name: string; norm: string; city: string | null; lat: number; lon: number;
  networks: number; nucleos: string[]; deps: number; wheelchair: boolean; ld: boolean; big: boolean;
}
export type MarginClass = "bag" | "plain";
export interface Route {
  id: number; network: "cercanias" | "avldmd"; short: string; long: string; productCode: string;
  nucleo: string | null; nucleoId: number | null; color: string | null; isBus: boolean;
  product: string; margin: MarginClass; combinado: boolean; fareFamily: FareFamily;
}
export type FareFamily = "AVE_LD" | "AVLO" | "AVANT" | "REGIONAL" | "CERCANIAS";
export interface Trip {
  id: number; net: 0 | 1; route: Route; service: number; train: string;
  stops: number[]; arr: number[]; dep: number[]; pd: number[]; rtKey: string; wheelchair: number;
}

const raw = RAW as any;
export const META = raw.meta as Record<string, string>;

// Stations where trains with baggage control (AVE, Alvia…) need 20 min to board.
const BIG = new Set(["17000", "60000", "18000", "03216", "65000", "71801", "51003", "54413", "04040", "50500"]);

export const stations: Station[] = raw.stations.map((r: any[], idx: number) => ({
  idx, id: r[0], name: r[1], norm: r[2], city: r[3], lat: r[4], lon: r[5], networks: r[6],
  nucleos: r[7] ? String(r[7]).split(",") : [], deps: r[8], wheelchair: r[9] === 1, ld: false, big: BIG.has(r[0]),
}));
export const stationById = new Map(stations.map((s) => [s.id, s]));

const PRODUCT: Record<string, string> = {
  AV006: "AVE", AV016: "AVE Internacional", LC112: "Avlo", GL012: "Euromed", AV008: "Avant", VRD: "Avant",
  GL023: "Intercity", GL026: "Alvia", VRE: "Regional Exprés", VRX: "Regional", VRR: "Regional",
  VRM: "Media Distancia", VRN: "Regional", VRFV: "Regional",
};
const BAG = new Set(["AVE", "AVE Internacional", "Avlo", "Euromed", "Avant", "Intercity", "Alvia"]);
const COMBINADO = new Set(["AVE", "AVE Internacional", "Euromed", "Alvia", "Intercity"]);

function family(product: string, network: string): FareFamily {
  if (network === "cercanias") return "CERCANIAS";
  if (product === "Avlo") return "AVLO";
  if (product === "Avant") return "AVANT";
  if (/Regional|Media/.test(product)) return "REGIONAL";
  return "AVE_LD";
}

/** Line colour from the GTFS, except purples/magentas (too close to Renfe's corporate colour → no branding). */
function safeColor(c: string | null): string | null {
  if (!c) return null;
  const hex = String(c).replace("#", ""); if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  if (0.2126 * r + 0.7152 * g + 0.0722 * b > 0.85) return null;   // near-white (AV/LD feed): let the UI use the product colour
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d > 0.15) {
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
    if (h >= 238 && h <= 340) return "#4F5D75";
  }
  return `#${hex.toUpperCase()}`;
}

export const routes = new Map<number, Route>();
for (const r of raw.routes as any[]) {
  const [id, network, short, long, productCode, nucleo, color, nucleoId, type] = r;
  const product = network === "cercanias"
    ? (String(nucleo ?? "").startsWith("Rodalies") ? "Rodalies" : "Cercanías")
    : PRODUCT[productCode] ?? (short || "Tren");
  routes.set(id, {
    id, network, short, long, productCode, nucleo, nucleoId, color: safeColor(color),
    isBus: type === 3, product, margin: BAG.has(product) ? "bag" : "plain", combinado: COMBINADO.has(product),
    fareFamily: family(product, network),
  });
}

export const trips: Trip[] = (raw.trips as any[]).map((r) => ({
  id: r[0], net: r[1], route: routes.get(r[2])!, service: r[3], train: String(r[4]),
  stops: (r[5] as string[]).map((id) => stationById.get(id)?.idx ?? -1), arr: r[6], dep: r[7], pd: r[8], rtKey: r[9], wheelchair: r[10],
})).filter((t) => t.route && t.stops.every((s) => s >= 0));

for (const t of trips) if (t.route.margin === "bag") for (const s of t.stops) stations[s].ld = true;

export const servicesByDate = new Map<number, Set<number>>();
for (const [date, svc] of raw.serviceDates as [number, number][]) {
  let s = servicesByDate.get(date); if (!s) servicesByDate.set(date, (s = new Set())); s.add(svc);
}

/** Minimum transfer at the same station published in the GTFS (minutes), keyed by station idx. */
export const gtfsSameStationMin = new Map<number, number>();
/** Walking minutes between nearby stations (Google-measured + 3 min, or GTFS transfers). */
export const walks = new Map<number, { to: number; min: number }[]>();
function addWalk(a: number, b: number, min: number) {
  let l = walks.get(a); if (!l) walks.set(a, (l = []));
  const cur = l.find((x) => x.to === b);
  if (cur) cur.min = Math.max(cur.min, min); else l.push({ to: b, min });
}
for (const [a, b, sec] of raw.transfers as [string, string, number][]) {
  const sa = stationById.get(a), sb = stationById.get(b); if (!sa || !sb) continue;
  const min = Math.ceil(sec / 60);
  if (sa === sb) gtfsSameStationMin.set(sa.idx, Math.max(gtfsSameStationMin.get(sa.idx) ?? 0, min));
  else addWalk(sa.idx, sb.idx, min);
}
for (const [k, min] of Object.entries(raw.walks as Record<string, number>)) {
  const [a, b] = k.split("|"); const sa = stationById.get(a), sb = stationById.get(b);
  if (sa && sb) addWalk(sa.idx, sb.idx, min);
}

export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const dateWindow = (() => {
  const start = Number(META.window_start), end = Math.min(Number(META.cer_end), Number(META.ld_end));
  return { start, end };
})();

// ------------------------------------------------------------ station search
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[·.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export { norm };

export function stationLabel(s: Station): string {
  const parts: string[] = [];
  if (s.nucleos.length) parts.push(s.nucleos.map((n) => n.startsWith("Rodalies") ? "Rodalies" : `Cercanías ${n}`).filter((v, i, a) => a.indexOf(v) === i).join(", "));
  if (s.ld) parts.push("AVE / Larga Distancia"); else if (s.networks & 1) parts.push("Media Distancia");
  return parts.join(" · ");
}

export function searchStations(q: string, limit = 8): Station[] {
  const n = norm(q); if (!n) return [];
  const words = n.split(" ");
  const scored: [number, Station][] = [];
  for (const s of stations) {
    if (!words.every((w) => s.norm.includes(w))) continue;
    let score = Math.log10(1 + s.deps);
    if (s.norm.startsWith(n)) score += 6;
    else if (s.norm.split(" ").some((w) => w.startsWith(words[0]))) score += 3;
    if (s.norm === n) score += 10;
    scored.push([score, s]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map((x) => x[1]);
}
