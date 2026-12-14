// Measures walking time between every pair of stations closer than 1.3 km with Google Routes (computeRouteMatrix, WALK).
// Output: data/walks-google.json { "a|b": minutes } (street walking time + 3 min to get in/out of the stations).
// Usage: GOOGLE_MAPS_API_KEY=... node scripts/google-walks.ts && npm run export-data
import { writeFileSync } from "node:fs";
import RAW from "../data/gtfs.json" with { type: "json" };
const KEY = process.env.GOOGLE_MAPS_API_KEY;
if (!KEY) throw new Error("Falta GOOGLE_MAPS_API_KEY");
const st = (RAW as any).stations.map(([id, name, , , lat, lon]: any[]) => ({ id, name, lat, lon }));
const km = (a: any, b: any) => {
  const R = 6371, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const byOrigin = new Map<any, any[]>();
let pairs = 0;
for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) {
  if (Math.abs(st[i].lat - st[j].lat) > 0.02 || Math.abs(st[i].lon - st[j].lon) > 0.025 || km(st[i], st[j]) > 1.3) continue;
  if (!byOrigin.has(st[i])) byOrigin.set(st[i], []);
  byOrigin.get(st[i])!.push(st[j]); pairs++;
}
console.log(`${pairs} pares en ${byOrigin.size} peticiones`);
const out: Record<string, number> = {};
const wp = (s: any) => ({ waypoint: { location: { latLng: { latitude: s.lat, longitude: s.lon } } } });
let n = 0;
for (const [o, ds] of byOrigin) {
  const res = await fetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY, "X-Goog-FieldMask": "originIndex,destinationIndex,duration,condition" },
    body: JSON.stringify({ origins: [wp(o)], destinations: ds.map(wp), travelMode: "WALK" }),
  });
  const rows = await res.json() as any[];
  if (!Array.isArray(rows)) { console.error(o.name, rows); continue; }
  for (const r of rows) {
    if (r.condition !== "ROUTE_EXISTS" || !r.duration) continue;
    const min = Math.ceil(parseInt(r.duration) / 60) + 3;
    const d = ds[r.destinationIndex];
    out[`${o.id}|${d.id}`] = out[`${d.id}|${o.id}`] = min;
  }
  if (++n % 50 === 0) console.log(n);
}
writeFileSync(new URL("../data/walks-google.json", import.meta.url), JSON.stringify(out));
console.log(`${Object.keys(out).length / 2} pares medidos`);
