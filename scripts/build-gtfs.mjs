#!/usr/bin/env node
// Build a compact SQLite (D1-importable) timetable DB from Renfe's two static GTFS feeds.
//
//   node build.mjs [--days 60] [--start YYYYMMDD] [--skip-download] [--keep-raw] [--no-shapes]
//
// Outputs (in ./out):
//   gtfs.sql       plain SQL dump (CREATE + multi-row INSERT, no BEGIN/COMMIT) -> `wrangler d1 execute DB --remote --file out/gtfs.sql`
//   gtfs.sqlite    the same loaded into SQLite via the sqlite3 CLI (for local testing)
//   stations.json  station list for in-Worker fuzzy search (static asset)
//
// Source data: Renfe Data (data.renfe.com), CC BY 4.0.
// Requires: node >= 22, `unzip` and `sqlite3` CLIs.

import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const RAW = join(OUT, 'raw');

const FEEDS = {
  avldmd: 'https://ssl.renfe.com/gtransit/Fichero_AV_LD/google_transit.zip',
  cercanias: 'https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip',
};

// Cercanías "núcleo" = first 2 chars of route_id (e.g. 40T0001C1 -> 40).
const NUCLEOS = {
  10: 'Madrid', 20: 'Asturias', 30: 'Sevilla', 31: 'Cádiz', 32: 'Málaga', 40: 'Valencia',
  41: 'Murcia/Alicante', 45: 'Cartagena', 46: 'Ferrol', 47: 'León', 50: 'Rodalies de Catalunya',
  51: 'Rodalies de Catalunya', 60: 'Bilbao', 61: 'San Sebastián', 62: 'Santander', 70: 'Zaragoza',
};

// ---------- args ----------
const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes(name);
const DAYS = Number(arg('--days', 60)); // AV feed reaches ~6-7 weeks ahead, Cercanías 30 days; size barely depends on it
const todayMadrid = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date()).replaceAll('-', '');
// start one day early so "after midnight" queries can see yesterday's >24:00 trips
const START = arg('--start', addDays(todayMadrid, -1));
const WINDOW = Array.from({ length: DAYS + 1 }, (_, i) => addDays(START, i));
const WINDOW_SET = new Set(WINDOW);

// ---------- helpers ----------
function addDays(yyyymmdd, n) {
  const d = new Date(Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8) + n));
  return d.toISOString().slice(0, 10).replaceAll('-', '');
}
const dow = (yyyymmdd) => new Date(Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8))).getUTCDay(); // 0=Sun
const toMin = (t) => { if (!t) return null; const [h, m] = t.split(':'); return +h * 60 + +m; }; // "8:30:00" and "25:04:00" ok
export function normalize(s) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[·.]/g, '')            // Col.lanzo / l·l
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
function splitCsv(line) {
  if (!line.includes('"')) return line.split(',');
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
// Streams a GTFS file; calls fn(row, rawFields) with trimmed values keyed by trimmed header.
async function readCsv(path, fn) {
  if (!existsSync(path)) return 0;
  const rl = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  let header = null, n = 0;
  for await (let line of rl) {
    if (!header) { header = splitCsv(line.replace(/^﻿/, '')).map((h) => h.trim()); continue; }
    if (!line.trim()) continue;
    const raw = splitCsv(line), row = {};
    for (let i = 0; i < header.length; i++) row[header[i]] = (raw[i] ?? '').trim();
    fn(row, raw); n++;
  }
  return n;
}
function encodePolyline(points) { // Google polyline, precision 5
  let out = '', pl = 0, pn = 0;
  const enc = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lat, lon] of points) { const a = Math.round(lat * 1e5), o = Math.round(lon * 1e5); out += enc(a - pl) + enc(o - pn); pl = a; pn = o; }
  return out;
}

// ---------- download ----------
async function download() {
  rmSync(RAW, { recursive: true, force: true });
  const meta = {};
  for (const [net, url] of Object.entries(FEEDS)) {
    const dir = join(RAW, net); mkdirSync(dir, { recursive: true });
    const zip = join(RAW, `${net}.zip`);
    process.stderr.write(`downloading ${url}\n`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    await writeFile(zip, Buffer.from(await res.arrayBuffer()));
    meta[net] = { url, last_modified: res.headers.get('last-modified'), zip_bytes: statSync(zip).size };
  }
  writeFileSync(join(RAW, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

// ---------- main ----------
mkdirSync(OUT, { recursive: true });
const feedMeta = flag('--skip-download') && existsSync(join(RAW, 'meta.json'))
  ? JSON.parse((await import('node:fs')).readFileSync(join(RAW, 'meta.json'), 'utf8'))
  : await download();
// extract (Cercanías stop_times.txt alone is ~280 MB unzipped: fixed-width, space-padded rows)
for (const net of Object.keys(FEEDS)) {
  const dir = join(RAW, net); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  execFileSync('unzip', ['-o', '-q', join(RAW, `${net}.zip`), '-d', dir]);
}

const stations = new Map();   // id -> {id,name,lat,lon,networks,nucleos:Set,wheelchair,deps}
const routes = new Map();     // `${net}:${gtfs_id}` -> route obj
const trips = [];             // final trips
const serviceIds = new Map(); // dateset string -> int
const stopTimes = [];         // [trip, seq, stop, arr, dep, pd]
const shapes = new Map();     // shape_id -> [[lat,lon,seq]]
const transfers = [];
const cerServiceDates = [];   // [service_id, date]

function addStation(id, name, lat, lon, net, wheelchair) {
  let s = stations.get(id);
  if (!s) stations.set(id, s = { id, name, lat: +lat, lon: +lon, networks: 0, nucleos: new Set(), wheelchair: 0, deps: 0 });
  s.networks |= net === 'avldmd' ? 1 : 2;
  if (net === 'avldmd') s.name = name; // AV feed names are identical where shared; prefer them
  if (wheelchair === '1') s.wheelchair = 1;
}
function serviceFor(dates) {
  const key = dates.join(',');
  let id = serviceIds.get(key);
  if (id === undefined) serviceIds.set(key, id = serviceIds.size + 1);
  return id;
}

// ===== AV / LD / MD =====
{
  const dir = join(RAW, 'avldmd');
  await readCsv(join(dir, 'stops.txt'), (r) => addStation(r.stop_id, r.stop_name, r.stop_lat, r.stop_lon, 'avldmd', r.wheelchair_boarding));
  await readCsv(join(dir, 'routes.txt'), (r) => {
    const o = stations.get(r.route_id.slice(0, 5))?.name, d = stations.get(r.route_id.slice(5, 10))?.name;
    routes.set(`avldmd:${r.route_id}`, {
      gtfs_id: r.route_id, network: 'avldmd', short_name: r.route_short_name,
      long_name: r.route_long_name || (o && d ? `${o} - ${d}` : ''), product: r.route_id.slice(10),
      nucleo_id: null, nucleo: null, color: r.route_color, text_color: r.route_text_color, type: +r.route_type,
    });
  });
  // calendar: per-trip services with explicit ranges + calendar_dates exceptions
  const cal = new Map();
  await readCsv(join(dir, 'calendar.txt'), (r) => {
    const days = [r.sunday, r.monday, r.tuesday, r.wednesday, r.thursday, r.friday, r.saturday].map((x) => x === '1');
    const set = new Set(WINDOW.filter((d) => d >= r.start_date && d <= r.end_date && days[dow(d)]));
    cal.set(r.service_id, set);
  });
  await readCsv(join(dir, 'calendar_dates.txt'), (r) => {
    let set = cal.get(r.service_id); if (!set) cal.set(r.service_id, set = new Set());
    if (!WINDOW_SET.has(r.date)) return;
    if (r.exception_type === '1') set.add(r.date); else set.delete(r.date);
  });
  const tripInfo = new Map();
  await readCsv(join(dir, 'trips.txt'), (r) => tripInfo.set(r.trip_id, r));
  const st = new Map();
  await readCsv(join(dir, 'stop_times.txt'), (r) => {
    let a = st.get(r.trip_id); if (!a) st.set(r.trip_id, a = []);
    a.push([+r.stop_sequence, r.stop_id, toMin(r.arrival_time), toMin(r.departure_time), (r.pickup_type === '1' ? 1 : 0) | (r.drop_off_type === '1' ? 2 : 0)]);
  });
  // Quirk: one commercial train is published as several overlapping trips (trip_id digit 6 = variant 1..6),
  // e.g. train 3113 = Madrid-Barcelona (v1) + Madrid-Lleida (v4) + Zaragoza-Barcelona (v3)..., often active on the
  // same date. Per (train, date) drop any trip whose stops are all contained in a longer active trip.
  const byTrain = new Map();
  for (const [tripId, t] of tripInfo) {
    const stops = st.get(tripId); if (!stops?.length) continue;
    stops.sort((a, b) => a[0] - b[0]);
    t._dates = cal.get(t.service_id) ?? new Set(); t._stops = stops; t._set = new Set(stops.map((s) => s[1]));
    let a = byTrain.get(t.trip_short_name); if (!a) byTrain.set(t.trip_short_name, a = []); a.push(t);
  }
  let collapsed = 0;
  for (const group of byTrain.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => b._stops.length - a._stops.length);
    for (const d of WINDOW) {
      const active = group.filter((t) => t._dates.has(d));
      for (let i = 1; i < active.length; i++) {
        if (active.slice(0, i).some((big) => big._dates.has(d) && [...active[i]._set].every((s) => big._set.has(s)))) {
          active[i]._dates.delete(d); collapsed++;
        }
      }
    }
  }
  process.stderr.write(`avldmd: dropped ${collapsed} redundant segment trip-days\n`);
  for (const [tripId, t] of tripInfo) {
    const dates = [...t._dates ?? []].sort();
    const stops = t._stops;
    if (!dates.length || !stops?.length) continue;
    trips.push({
      network: 'avldmd', routeKey: `avldmd:${t.route_id}`, service: serviceFor(dates), ndates: dates.length,
      train: String(+t.trip_short_name || t.trip_short_name), gtfs_trip_id: tripId, rt_key: tripId,
      shape: t.shape_id || null, wheelchair: +t.wheelchair_accessible || 0, stops,
    });
  }
}

// ===== Cercanías / Rodalies =====
{
  const dir = join(RAW, 'cercanias');
  await readCsv(join(dir, 'stops.txt'), (r) => addStation(r.stop_id, r.stop_name, r.stop_lat, r.stop_lon, 'cercanias', r.wheelchair_boarding));
  await readCsv(join(dir, 'routes.txt'), (r, raw) => {
    const nuc = r.route_id.slice(0, 2);
    // long_name is fixed-width "Origin<pad to 40>-Destination<pad>"
    const ln = raw[2] ?? '';
    const [o, d] = ln[40] === '-' ? [ln.slice(0, 40), ln.slice(41)] : ln.split(/\s+-/);
    routes.set(`cercanias:${r.route_id}`, {
      gtfs_id: r.route_id, network: 'cercanias', short_name: r.route_short_name,
      long_name: d !== undefined ? `${o.trim()} - ${d.trim()}` : r.route_long_name, product: r.route_short_name,
      nucleo_id: +nuc, nucleo: NUCLEOS[+nuc] ?? null, color: r.route_color, text_color: r.route_text_color, type: +r.route_type,
    });
  });
  // each cercanías service_id is exactly one day (e.g. 1042X -> 20261209); window is ~30 days
  const svcDate = new Map();
  await readCsv(join(dir, 'calendar.txt'), (r) => {
    // defensive: expand like a normal calendar, though in practice start_date === end_date
    const days = [r.sunday, r.monday, r.tuesday, r.wednesday, r.thursday, r.friday, r.saturday].map((x) => x === '1');
    for (let d = r.start_date; d <= r.end_date; d = addDays(d, 1)) if (days[dow(d)]) {
      cerServiceDates.push([r.service_id, d]);
      if (WINDOW_SET.has(d)) { let s = svcDate.get(r.service_id); if (!s) svcDate.set(r.service_id, s = []); s.push(d); }
    }
  });
  const tripInfo = new Map();
  await readCsv(join(dir, 'trips.txt'), (r) => tripInfo.set(r.trip_id, r));
  const st = new Map();
  await readCsv(join(dir, 'stop_times.txt'), (r) => {
    let a = st.get(r.trip_id); if (!a) st.set(r.trip_id, a = []);
    a.push([+r.stop_sequence, r.stop_id, toMin(r.arrival_time), toMin(r.departure_time), 0]);
  });
  // Dedupe the per-day expanded trips into patterns: same route + train + identical stop/time list
  const patterns = new Map();
  for (const [tripId, t] of tripInfo) {
    const dates = svcDate.get(t.service_id); const stops = st.get(tripId);
    if (!dates || !stops?.length) continue;
    stops.sort((a, b) => a[0] - b[0]);
    const rtKey = tripId.startsWith(t.service_id) ? tripId.slice(t.service_id.length) : tripId; // "19799C1"
    const sig = `${t.route_id}|${rtKey}|${t.shape_id}|` + stops.map((s) => `${s[1]}@${s[2]}/${s[3]}`).join(',');
    let p = patterns.get(sig);
    if (!p) patterns.set(sig, p = {
      network: 'cercanias', routeKey: `cercanias:${t.route_id}`, dates: [], train: String(+rtKey.slice(0, 5) || rtKey.slice(0, 5)),
      gtfs_trip_id: tripId, rt_key: rtKey, shape: t.shape_id || null, wheelchair: +t.wheelchair_accessible || 0, stops,
    });
    p.dates.push(...dates);
  }
  for (const p of patterns.values()) {
    p.dates = [...new Set(p.dates)].sort();
    p.service = serviceFor(p.dates); p.ndates = p.dates.length; delete p.dates;
    trips.push(p);
  }
  if (!flag('--no-shapes')) {
    await readCsv(join(dir, 'shapes.txt'), (r) => {
      let a = shapes.get(r.shape_id); if (!a) shapes.set(r.shape_id, a = []);
      a.push([+r.shape_pt_lat, +r.shape_pt_lon, +r.shape_pt_sequence]);
    });
  }
  await readCsv(join(dir, 'transfers.txt'), (r) => transfers.push([r.from_stop_id, r.to_stop_id, r.from_route_id || null, r.to_route_id || null, +r.transfer_type, +r.min_transfer_time || null]));
}

// ---------- assemble ----------
const routeIds = new Map(); let rid = 0;
for (const [k, r] of routes) { r.id = ++rid; routeIds.set(k, rid); }
const usedRoutes = new Set();
trips.sort((a, b) => (a.network.localeCompare(b.network)) || (a.stops[0][3] - b.stops[0][3]));
trips.forEach((t, i) => {
  t.id = i + 1; t.route = routeIds.get(t.routeKey); usedRoutes.add(t.route);
  t.origin = t.stops[0][1]; t.dest = t.stops.at(-1)[1];
  t.dep = t.stops[0][3] ?? t.stops[0][2]; t.arr = t.stops.at(-1)[2] ?? t.stops.at(-1)[3];
  t.stops.forEach((s, seq) => {
    const arr = s[2] ?? s[3], dep = s[3] ?? s[2];
    stopTimes.push([t.id, seq, s[1], arr, dep, s[4]]);
    const st = stations.get(s[1]);
    if (st) { st.deps += t.ndates * (t.network === 'avldmd' ? 10 : 1); /* ranking weight: favour long-distance hubs */ if (t.network === 'cercanias') st.nucleos.add(routes.get(t.routeKey).nucleo); }
  });
});
// city = normalized prefix before first "-" when >=2 stations share it (Madrid-*, València-*, Barcelona-*)
const prefixCount = new Map();
for (const s of stations.values()) {
  s.norm = normalize(s.name);
  if (s.name.includes('-')) { const p = normalize(s.name.split('-')[0]); s._p = p; prefixCount.set(p, (prefixCount.get(p) ?? 0) + 1); }
}
for (const s of stations.values()) s.city = s._p && prefixCount.get(s._p) >= 2 ? s._p : null;

// ---------- SQL ----------
const sqlPath = join(OUT, 'gtfs.sql');
const out = createWriteStream(sqlPath);
const q = (v) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`;
function insert(table, cols, rows) {
  const head = `INSERT INTO ${table}(${cols.join(',')}) VALUES\n`;
  let buf = [], len = 0;
  const flush = () => { if (buf.length) out.write(head + buf.join(',\n') + ';\n'); buf = []; len = 0; };
  for (const r of rows) { const v = `(${r.map(q).join(',')})`; if (len + v.length > 90_000) flush(); buf.push(v); len += v.length + 2; } // D1: <100KB/statement
  flush();
}
out.write(`-- Renfe GTFS compact build ${new Date().toISOString()} window ${WINDOW[0]}..${WINDOW.at(-1)}
-- Source: Renfe Data (data.renfe.com), CC BY 4.0
DROP TABLE IF EXISTS meta; DROP TABLE IF EXISTS stations; DROP TABLE IF EXISTS routes; DROP TABLE IF EXISTS trips;
DROP TABLE IF EXISTS stop_times; DROP TABLE IF EXISTS service_dates; DROP TABLE IF EXISTS cer_service_dates;
DROP TABLE IF EXISTS shapes; DROP TABLE IF EXISTS transfers;
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE stations(
  id TEXT PRIMARY KEY,          -- ADIF 5-digit code, shared by both feeds ('65000' = Valencia Nord)
  name TEXT NOT NULL, norm TEXT NOT NULL, city TEXT,
  lat REAL, lon REAL,
  networks INTEGER NOT NULL,    -- bitmask 1=avldmd 2=cercanias
  nucleos TEXT,                 -- cercanías núcleo names, comma separated
  wheelchair INTEGER,
  deps INTEGER                  -- ranking weight: stop events in window (AV/LD/MD x10)
) WITHOUT ROWID;
CREATE TABLE routes(
  id INTEGER PRIMARY KEY, gtfs_id TEXT NOT NULL, network TEXT NOT NULL, -- 'cercanias' | 'avldmd'
  short_name TEXT, long_name TEXT, product TEXT, nucleo_id INTEGER, nucleo TEXT,
  color TEXT, text_color TEXT, type INTEGER);
CREATE TABLE trips(
  id INTEGER PRIMARY KEY, network TEXT NOT NULL, route INTEGER NOT NULL, service INTEGER NOT NULL,
  train TEXT NOT NULL,          -- commercial train number, e.g. '1071', '19799'
  gtfs_trip_id TEXT NOT NULL,   -- avldmd: exact GTFS/GTFS-RT trip_id; cercanias: trip_id of one representative day
  rt_key TEXT NOT NULL,         -- avldmd: trip_id; cercanias: trip_id minus 5-char service prefix ('19799C1')
  origin TEXT, dest TEXT, dep INTEGER, arr INTEGER, shape TEXT, wheelchair INTEGER);
CREATE TABLE stop_times(
  trip INTEGER NOT NULL, seq INTEGER NOT NULL, stop TEXT NOT NULL,
  arr INTEGER, dep INTEGER,     -- minutes after service-day midnight (can exceed 1440)
  pd INTEGER NOT NULL DEFAULT 0, -- bit0: no pickup, bit1: no drop-off
  PRIMARY KEY(trip, seq)) WITHOUT ROWID;
CREATE TABLE service_dates(date INTEGER NOT NULL, service INTEGER NOT NULL, PRIMARY KEY(date, service)) WITHOUT ROWID;
CREATE TABLE cer_service_dates(service_id TEXT PRIMARY KEY, date INTEGER NOT NULL) WITHOUT ROWID; -- for GTFS-RT trip_id -> date
CREATE TABLE shapes(id TEXT PRIMARY KEY, polyline TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE transfers(from_stop TEXT, to_stop TEXT, from_route TEXT, to_route TEXT, type INTEGER, min_time INTEGER);
`);
insert('meta', ['key', 'value'], [
  ['built_at', new Date().toISOString()], ['window_start', WINDOW[0]], ['window_end', WINDOW.at(-1)],
  ['feeds', JSON.stringify(feedMeta)], ['license', 'CC BY 4.0 - Renfe Data (data.renfe.com)'],
]);
insert('stations', ['id', 'name', 'norm', 'city', 'lat', 'lon', 'networks', 'nucleos', 'wheelchair', 'deps'],
  [...stations.values()].filter((s) => s.deps > 0).map((s) => [s.id, s.name, s.norm, s.city, s.lat, s.lon, s.networks, [...s.nucleos].join(',') || null, s.wheelchair, s.deps]));
insert('routes', ['id', 'gtfs_id', 'network', 'short_name', 'long_name', 'product', 'nucleo_id', 'nucleo', 'color', 'text_color', 'type'],
  [...routes.values()].filter((r) => usedRoutes.has(r.id)).map((r) => [r.id, r.gtfs_id, r.network, r.short_name, r.long_name, r.product, r.nucleo_id, r.nucleo, r.color || null, r.text_color || null, r.type]));
insert('trips', ['id', 'network', 'route', 'service', 'train', 'gtfs_trip_id', 'rt_key', 'origin', 'dest', 'dep', 'arr', 'shape', 'wheelchair'],
  trips.map((t) => [t.id, t.network, t.route, t.service, t.train, t.gtfs_trip_id, t.rt_key, t.origin, t.dest, t.dep, t.arr, t.shape, t.wheelchair]));
insert('stop_times', ['trip', 'seq', 'stop', 'arr', 'dep', 'pd'], stopTimes);
const sd = [];
for (const [key, id] of serviceIds) for (const d of key.split(',')) sd.push([+d, id]);
insert('service_dates', ['date', 'service'], sd);
insert('cer_service_dates', ['service_id', 'date'], cerServiceDates.map(([s, d]) => [s, +d]));
const usedShapes = new Set(trips.map((t) => t.shape));
insert('shapes', ['id', 'polyline'], [...shapes].filter(([id]) => usedShapes.has(id)).map(([id, pts]) => [id, encodePolyline(pts.sort((a, b) => a[2] - b[2]))]));
insert('transfers', ['from_stop', 'to_stop', 'from_route', 'to_route', 'type', 'min_time'], transfers);
out.write(`CREATE INDEX st_stop_dep ON stop_times(stop, dep);
CREATE INDEX trips_train ON trips(train);
CREATE INDEX trips_rt ON trips(rt_key);
CREATE INDEX stations_norm ON stations(norm);
CREATE INDEX stations_city ON stations(city);
`);
await new Promise((r) => out.end(r));

// stations.json for in-memory fuzzy search in the Worker
writeFileSync(join(OUT, 'stations.json'), JSON.stringify([...stations.values()].filter((s) => s.deps > 0)
  .map((s) => ({ id: s.id, name: s.name, norm: s.norm, city: s.city, lat: s.lat, lon: s.lon, net: s.networks, nuc: [...s.nucleos].join(',') || undefined, w: s.deps }))));

// ---------- load into sqlite ----------
const dbPath = join(OUT, 'gtfs.sqlite');
rmSync(dbPath, { force: true });
execFileSync('sqlite3', [dbPath], { input: `PRAGMA journal_mode=OFF;\nPRAGMA synchronous=OFF;\nBEGIN;\n.read '${sqlPath}'\nCOMMIT;\nANALYZE;\nVACUUM;\n`, stdio: ['pipe', 'ignore', 'inherit'] });

if (!flag('--keep-raw')) for (const net of Object.keys(FEEDS)) rmSync(join(RAW, net), { recursive: true, force: true });

const mb = (p) => (statSync(p).size / 1e6).toFixed(1) + ' MB';
console.log(JSON.stringify({
  window: `${WINDOW[0]}..${WINDOW.at(-1)}`, stations: [...stations.values()].filter((s) => s.deps > 0).length,
  routes: usedRoutes.size, trips: trips.length, stop_times: stopTimes.length, services: serviceIds.size, service_dates: sd.length,
  shapes: usedShapes.size, sql: mb(sqlPath), sqlite: mb(dbPath), stations_json: mb(join(OUT, 'stations.json')),
}, null, 1));
