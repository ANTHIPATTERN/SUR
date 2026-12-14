// Range-RAPTOR over the merged Renfe timetable. Multi-source (door → several stations with access minutes),
// multi-target (several stations with egress minutes), up to 4 trains, minimum transfer by train type.
import { stations, trips, servicesByDate, gtfsSameStationMin, walks, type Trip, type MarginClass } from "./data.ts";
import { addDays } from "./time.ts";

/** A trip on a concrete service date, with times in minutes relative to the SEARCH date's midnight. */
export interface Inst {
  trip: Trip; serviceDate: number; off: number;
  arr: number[]; dep: number[];          // real (delay applied when live data exists)
  sArr: number[]; sDep: number[];        // scheduled
  pd: number[];                          // bit0 no pickup, bit1 no drop-off (skipped stops get 3)
  delayMin: number; delayFrom: number;   // live delay and the stop index it starts at (-1 = none)
  accessible: boolean; live: boolean;
}
/** Live adjustment for one instance (null = no live data). */
export interface Adjust { canceled?: boolean; delayMin?: number; fromIdx?: number; skipped?: Set<number>; accessible?: boolean }
export type Adjuster = (trip: Trip, serviceDate: number, off: number) => Adjust | null;

interface Pattern { stops: number[]; margin: MarginClass; trips: Inst[] }
export interface Timetable { date: number; patterns: Pattern[]; atStop: [number, number][][]; canceled: Inst[] }

export function marginAt(margin: MarginClass, stop: number): number {
  const base = margin === "bag" ? (stations[stop].big ? 20 : 15) : 5;
  return Math.max(base, gtfsSameStationMin.get(stop) ?? 0);
}

const cache = new Map<string, Timetable>();

/** Timetable for a search date: trips of that day, of the day before after midnight (−24 h) and early trips of the next day (+24 h). */
export function timetable(date: number, adjust?: Adjuster, cacheKey?: string): Timetable {
  const key = `${date}|${cacheKey ?? "static"}`;
  const hit = cache.get(key); if (hit) return hit;
  const insts: Inst[] = [], canceled: Inst[] = [];
  const days: [number, number][] = [[addDays(date, -1), -1440], [date, 0], [addDays(date, 1), 1440]];
  for (const [d, off] of days) {
    const svc = servicesByDate.get(d); if (!svc) continue;
    for (const t of trips) {
      if (!svc.has(t.service)) continue;
      const last = t.dep[t.dep.length - 1] ?? t.arr[t.arr.length - 1];
      if (off < 0 && last < 1440) continue;         // yesterday: only trips running past midnight
      if (off > 0 && t.dep[0] > 6 * 60) continue;    // tomorrow: only the early morning
      const a = adjust?.(t, d, off) ?? null;
      const delay = Math.max(0, Math.round(a?.delayMin ?? 0)), from = a?.fromIdx ?? 0;
      const sArr = t.arr.map((x) => x + off), sDep = t.dep.map((x) => x + off);
      const inst: Inst = {
        trip: t, serviceDate: d, off, sArr, sDep,
        arr: delay ? sArr.map((x, i) => (i >= from ? x + delay : x)) : sArr,
        dep: delay ? sDep.map((x, i) => (i >= from ? x + delay : x)) : sDep,
        pd: a?.skipped?.size ? t.pd.map((p, i) => (a.skipped!.has(i) ? 3 : p)) : t.pd,
        delayMin: delay, delayFrom: a ? from : -1,
        accessible: a?.accessible ?? t.wheelchair === 1, live: !!a,
      };
      if (a?.canceled) { canceled.push(inst); continue; }
      insts.push(inst);
    }
  }
  // Group into RAPTOR routes: same stop sequence and margin class, split so trips never overtake each other.
  const groups = new Map<string, Inst[]>();
  for (const i of insts) {
    const k = `${i.trip.route.margin}|${i.trip.stops.join(",")}`;
    let g = groups.get(k); if (!g) groups.set(k, (g = [])); g.push(i);
  }
  const patterns: Pattern[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => a.dep[0] - b.dep[0]);
    const subs: Inst[][] = [];
    for (const i of g) {
      const sub = subs.find((s) => { const l = s[s.length - 1]; return i.dep.every((d, x) => d >= l.dep[x]) && i.arr.every((d, x) => d >= l.arr[x]); });
      if (sub) sub.push(i); else subs.push([i]);
    }
    for (const s of subs) patterns.push({ stops: s[0].trip.stops, margin: s[0].trip.route.margin, trips: s });
  }
  const atStop: [number, number][][] = stations.map(() => []);
  patterns.forEach((p, pi) => p.stops.forEach((s, pos) => atStop[s].push([pi, pos])));
  const tt = { date, patterns, atStop, canceled };
  if (cache.size > 6) cache.delete(cache.keys().next().value!);
  cache.set(key, tt);
  return tt;
}

export interface Endpoint { stop: number; min: number }
export type PlanLeg =
  | { kind: "ride"; inst: Inst; from: number; to: number; margin: number }   // from/to = stop positions in the trip
  | { kind: "walk"; from: number; to: number; min: number };                  // station idx
export interface Plan { dep: number; arr: number; trains: number; source: Endpoint; target: Endpoint; legs: PlanLeg[] }

export interface PlanOpts { maxTrips?: number; maxWait?: number; accessible?: boolean; skip?: (i: Inst) => boolean; maxIterations?: number }

const INF = 1e9;

export function plan(tt: Timetable, sources: Endpoint[], targets: Endpoint[], t0: number, tEnd: number, o: PlanOpts = {}): Plan[] {
  const K = o.maxTrips ?? 4, maxWait = o.maxWait ?? 120, N = stations.length;
  const okInst = (i: Inst) => (!o.skip || !o.skip(i)) && (!o.accessible || i.accessible);
  const okStop = (s: number) => !o.accessible || stations[s].wheelchair;
  const tau = Array.from({ length: K + 1 }, () => new Float64Array(N).fill(INF));
  const tauTrip = Array.from({ length: K + 1 }, () => new Float64Array(N).fill(INF));
  const pPat = Array.from({ length: K + 1 }, () => new Int32Array(N).fill(-1));
  const pTrip = Array.from({ length: K + 1 }, () => new Int32Array(N));
  const pBoard = Array.from({ length: K + 1 }, () => new Int32Array(N));
  const pAlight = Array.from({ length: K + 1 }, () => new Int32Array(N));
  const pWalk = Array.from({ length: K + 1 }, () => new Int32Array(N).fill(-1));
  const best = new Float64Array(N).fill(INF);
  const srcMin = new Map<number, number>(); for (const s of sources) if (okStop(s.stop)) srcMin.set(s.stop, Math.min(srcMin.get(s.stop) ?? INF, s.min));
  const tgtMin = new Map<number, number>(); for (const s of targets) if (okStop(s.stop)) tgtMin.set(s.stop, Math.min(tgtMin.get(s.stop) ?? INF, s.min));
  if (!srcMin.size || !tgtMin.size) return [];

  // Departure times (door) to iterate, latest first.
  const times = new Set<number>();
  for (const [s, a] of srcMin) for (const [pi, pos] of tt.atStop[s]) {
    const p = tt.patterns[pi]; if (pos === p.stops.length - 1) continue;
    const m = marginAt(p.margin, s);
    for (const i of p.trips) {
      if (i.pd[pos] & 1 || !okInst(i)) continue;
      const door = i.dep[pos] - m - a;
      if (door >= t0 && door <= tEnd) times.add(door);
    }
  }
  const deps = [...times].sort((a, b) => b - a).slice(0, o.maxIterations ?? 1500).sort((a, b) => b - a);
  const bestRec = new Float64Array(K + 1).fill(INF);
  const out: Plan[] = [];

  for (const t of deps) {
    let marked: number[] = [];
    for (const [s, a] of srcMin) {
      const v = t + a;
      if (v < tau[0][s]) { tau[0][s] = v; if (v < best[s]) best[s] = v; marked.push(s); }
    }
    for (let k = 1; k <= K && marked.length; k++) {
      const q = new Map<number, number>();
      for (const s of marked) for (const [pi, pos] of tt.atStop[s]) { const c = q.get(pi); if (c === undefined || pos < c) q.set(pi, pos); }
      const tripMarked: number[] = [];
      const targetBound = Math.min(...Array.from({ length: k + 1 }, (_, x) => bestRec[x]));
      for (const [pi, pos0] of q) {
        const p = tt.patterns[pi], st = p.stops, tr = p.trips;
        let cur = -1, board = -1;
        for (let i = pos0; i < st.length; i++) {
          const s = st[i];
          if (cur >= 0) {
            const inst = tr[cur], a = inst.arr[i];
            if (!(inst.pd[i] & 2) && a < best[s] && a < targetBound && okStop(s)) {
              tau[k][s] = a; tauTrip[k][s] = a; best[s] = a;
              pPat[k][s] = pi; pTrip[k][s] = cur; pBoard[k][s] = board; pAlight[k][s] = i; pWalk[k][s] = -1;
              tripMarked.push(s);
            }
          }
          const prev = tau[k - 1][s];
          if (prev >= INF || i === st.length - 1 || !okStop(s)) continue;
          const need = prev + marginAt(p.margin, s);
          if (cur >= 0 && need > tr[cur].dep[i]) continue;
          // earliest trip departing >= need (FIFO pattern → binary search, then skip non-boardable)
          let lo = 0, hi = cur >= 0 ? cur : tr.length;
          while (lo < hi) { const mid = (lo + hi) >> 1; if (tr[mid].dep[i] < need) lo = mid + 1; else hi = mid; }
          for (let j = lo; j < (cur >= 0 ? cur : tr.length); j++) {
            const inst = tr[j];
            if (inst.pd[i] & 1 || !okInst(inst)) continue;
            if (k > 1 && inst.dep[i] - prev > maxWait + marginAt(p.margin, s)) break;
            if (k === 1 && inst.dep[i] - need + t > tEnd) break;   // first train must leave the door inside the window
            cur = j; board = i; break;
          }
        }
      }
      // footpaths from stations reached by train in this round
      const next = new Set(tripMarked);
      for (const s of tripMarked) for (const w of walks.get(s) ?? []) {
        const v = tauTrip[k][s] + w.min;
        if (v < best[w.to] && v < tau[k][w.to] && okStop(w.to)) { tau[k][w.to] = v; best[w.to] = v; pWalk[k][w.to] = s; next.add(w.to); }
      }
      // record improved arrivals at the door
      let bestT = -1, bestV = INF;
      for (const [s, e] of tgtMin) { const v = tau[k][s] + e; if (v < bestV) { bestV = v; bestT = s; } }
      if (bestT >= 0 && bestV < bestRec[k]) {
        bestRec[k] = bestV;
        const plan = rebuild(tt, k, bestT, tau, tauTrip, pPat, pTrip, pBoard, pAlight, pWalk);
        if (plan) {
          const first = plan.legs[0];
          const source = { stop: first.kind === "ride" ? first.inst.trip.stops[first.from] : first.from, min: 0 };
          source.min = srcMin.get(source.stop) ?? 0;
          const target = { stop: bestT, min: tgtMin.get(bestT)! };
          const firstRide = plan.legs.find((l) => l.kind === "ride") as Extract<PlanLeg, { kind: "ride" }>;
          const dep = firstRide.inst.dep[firstRide.from] - firstRide.margin - source.min;
          out.push({ dep, arr: bestV, trains: k, source, target, legs: plan.legs });
        }
      }
      marked = [...next];
    }
  }
  return pareto(out, maxWait);
}

function rebuild(tt: Timetable, k: number, s: number, tau: Float64Array[], tauTrip: Float64Array[], pPat: Int32Array[], pTrip: Int32Array[], pBoard: Int32Array[], pAlight: Int32Array[], pWalk: Int32Array[]): { legs: PlanLeg[] } | null {
  const legs: PlanLeg[] = [];
  let stop = s;
  for (let r = k; r >= 1; r--) {
    if (pWalk[r][stop] >= 0) {
      const from = pWalk[r][stop];
      legs.unshift({ kind: "walk", from, to: stop, min: Math.round(tau[r][stop] - tauTrip[r][from]) });
      stop = from;
    }
    const pi = pPat[r][stop]; if (pi < 0) return null;
    const p = tt.patterns[pi], inst = p.trips[pTrip[r][stop]], b = pBoard[r][stop];
    legs.unshift({ kind: "ride", inst, from: b, to: pAlight[r][stop], margin: marginAt(p.margin, p.stops[b]) });
    stop = p.stops[b];
  }
  return { legs };
}

function pareto(list: Plan[], maxWait: number): Plan[] {
  // sanity: drop plans that violate waits or margins (possible with label reuse across iterations)
  const valid = list.filter((p) => {
    let prevArr = -INF, prevStop = -1;
    for (const l of p.legs) {
      if (l.kind === "walk") { prevArr += l.min; prevStop = l.to; continue; }
      const st = l.inst.trip.stops[l.from], dep = l.inst.dep[l.from];
      if (prevStop >= 0) {
        if (dep - prevArr < l.margin) return false;
        if (dep - prevArr > maxWait + l.margin) return false;
      }
      prevArr = l.inst.arr[l.to]; prevStop = l.inst.trip.stops[l.to];
      void st;
    }
    return true;
  });
  const sig = (p: Plan) => p.legs.map((l) => (l.kind === "ride" ? `${l.inst.trip.id}@${l.inst.serviceDate}:${l.from}-${l.to}` : `w${l.from}-${l.to}`)).join("|");
  const uniq = new Map<string, Plan>();
  for (const p of valid) { const k = sig(p); const c = uniq.get(k); if (!c || p.arr < c.arr) uniq.set(k, p); }
  const arr = [...uniq.values()];
  return arr.filter((a) => !arr.some((b) => b !== a && b.dep >= a.dep && b.arr <= a.arr && b.trains <= a.trains && (b.dep > a.dep || b.arr < a.arr || b.trains < a.trains)))
    .sort((a, b) => a.dep - b.dep || a.arr - b.arr);
}
