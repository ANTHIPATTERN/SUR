// data/gtfs.sqlite (scripts/build-gtfs.mjs) -> data/gtfs.json, compact columnar JSON that the Worker imports as a module.
import { DatabaseSync } from "node:sqlite";
import { writeFileSync, readFileSync, existsSync, copyFileSync } from "node:fs";
const SRC = new URL("./out/gtfs.sqlite", import.meta.url).pathname;
const DST = new URL("../data/gtfs.sqlite", import.meta.url).pathname;
if (existsSync(SRC)) copyFileSync(SRC, DST);
const WALKS = new URL("../data/walks-google.json", import.meta.url);
const db = new DatabaseSync(DST, { readOnly: true });
const all = (q: string) => db.prepare(q).all() as any[];
const st = all("SELECT trip, stop, arr, dep, pd FROM stop_times ORDER BY trip, seq");
const byTrip = new Map<number, any[]>();
for (const s of st) { let l = byTrip.get(s.trip); if (!l) byTrip.set(s.trip, (l = [])); l.push(s); }
const trips = all("SELECT id, network, route, service, train, gtfs_trip_id, rt_key, wheelchair FROM trips").map((r) => {
  const ss = byTrip.get(r.id) ?? [];
  return [r.id, r.network === "cercanias" ? 0 : 1, r.route, r.service, r.train,
    ss.map((s) => s.stop), ss.map((s) => s.arr ?? s.dep), ss.map((s) => s.dep ?? s.arr), ss.map((s) => s.pd ?? 0),
    r.network === "cercanias" ? r.rt_key : r.gtfs_trip_id, r.wheelchair ?? 0];
});
const lastDate = (net: string) => all(`SELECT max(d.date) m FROM service_dates d WHERE d.service IN (SELECT DISTINCT service FROM trips WHERE network='${net}')`)[0].m;
const meta = Object.fromEntries(all("SELECT key, value FROM meta WHERE key != 'feeds'").map((r) => [r.key, r.value]));
meta.cer_end = String(lastDate("cercanias")); meta.ld_end = String(lastDate("avldmd"));
const out = {
  meta,
  stations: all("SELECT id, name, norm, city, lat, lon, networks, nucleos, deps, wheelchair FROM stations").map((r) => [r.id, r.name, r.norm, r.city, r.lat, r.lon, r.networks, r.nucleos, r.deps ?? 0, r.wheelchair ?? 0]),
  routes: all("SELECT id, network, short_name, long_name, product, nucleo, color, nucleo_id, type FROM routes").map((r) => [r.id, r.network, r.short_name ?? "", r.long_name ?? "", r.product ?? "", r.nucleo, r.color, r.nucleo_id, r.type]),
  trips,
  serviceDates: all("SELECT date, service FROM service_dates").map((r) => [r.date, r.service]),
  transfers: all("SELECT from_stop, to_stop, min_time FROM transfers").filter((r) => r.min_time != null).map((r) => [r.from_stop, r.to_stop, r.min_time]),
  walks: existsSync(WALKS) ? JSON.parse(readFileSync(WALKS, "utf8")) : {},
};
writeFileSync(new URL("../data/gtfs.json", import.meta.url), JSON.stringify(out));
console.log("gtfs.json", (JSON.stringify(out).length / 1e6).toFixed(1), "MB", meta);
