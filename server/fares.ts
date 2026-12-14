// SIMULATED prices (Renfe publishes no open fare tables) + REAL rules: Combinado Cercanías and punctuality commitment.
import type { FareFamily } from "./data.ts";

export interface FareLeg { idx: number; family: FareFamily; product: string; label: string; km: number; train: string; date: string; dep: number; arr: number; nucleo: string | null; combinadoOk: boolean }

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}
const r05 = (x: number) => Math.round(x * 20) / 20;
const cents = (x: number) => Math.round(x * 100) / 100;

function cercaniasPrice(kmTotal: number): number {
  return kmTotal < 10 ? 1.7 : kmTotal < 20 ? 1.85 : kmTotal < 30 ? 2.6 : kmTotal < 45 ? 3.4 : kmTotal < 60 ? 4.05 : 5.5;
}
function basePrice(l: FareLeg): number {
  const r = hash(`${l.train}|${l.date}`);
  switch (l.family) {
    case "AVLO": return r05(Math.max(7, 3 + l.km * 0.035 * (0.6 + r * 0.9)));
    case "AVANT": return r05(2 + l.km * 0.075);
    case "REGIONAL": return r05(1.5 + l.km * 0.068);
    default: return r05(6 + l.km * 0.085 * (0.8 + r * 0.5));
  }
}

const CLASSES = [
  { id: "basico", label: "Básico", factor: 1, conditions: "Cambio: 10 € más la diferencia, hasta 24 h antes. Sin reembolso. Combinado Cercanías incluido." },
  { id: "elige", label: "Elige", factor: 1.35, conditions: "Primer cambio gratis. Reembolso del 70 %. Elección de asiento. Combinado Cercanías incluido." },
  { id: "premium", label: "Prémium", factor: 2.3, conditions: "Cambios gratis. Reembolso de hasta el 100 %. Asiento XL, comida a bordo y sala club." },
];

export interface Fare { id: string; label: string; total: number; conditions: string; lines: { label: string; amount: number }[] }

/**
 * Prices a journey. Cercanías legs are grouped into one trip per núcleo (consecutive legs) and priced by km.
 * Combinado Cercanías: a Cercanías trip is free when it falls 4 h before departure / 4 h after arrival of an
 * AVE, AVE Internacional, Euromed, Alvia or Intercity leg (one trip per núcleo). Never with Avlo, Avant or Regional.
 */
export function priceJourney(legs: FareLeg[]): { fares: Fare[]; combinadoLegs: Set<number>; combinadoText: string | null } {
  const eligible = legs.filter((l) => l.combinadoOk);
  // group consecutive Cercanías legs of the same núcleo
  const groups: FareLeg[][] = [];
  for (const l of legs) {
    if (l.family !== "CERCANIAS") continue;
    const g = groups[groups.length - 1];
    const prev = g?.[g.length - 1];
    if (g && prev && prev.nucleo === l.nucleo && legs.indexOf(prev) === legs.indexOf(l) - 1) g.push(l); else groups.push([l]);
  }
  const combinadoLegs = new Set<number>(), usedNucleo = new Set<string>();
  for (const g of groups) {
    const dep = g[0].dep, arr = g[g.length - 1].arr, nuc = g[0].nucleo ?? "?";
    const ok = eligible.some((e) => dep >= e.dep - 240 && arr <= e.arr + 240) && !usedNucleo.has(nuc);
    if (ok) { usedNucleo.add(nuc); for (const l of g) combinadoLegs.add(l.idx); }
  }
  const hasLD = legs.some((l) => l.family === "AVE_LD");
  const classes = hasLD ? CLASSES : [{ id: "sencillo", label: "Sencillo", factor: 1, conditions: "Un billete para todo el viaje. Sin cambios ni reembolso en esta demo." }];
  const fares: Fare[] = classes.map((c) => {
    const lines: { label: string; amount: number }[] = [];
    for (const l of legs) {
      if (l.family === "CERCANIAS") continue;
      lines.push({ label: l.label, amount: cents(basePrice(l) * (l.family === "AVE_LD" ? c.factor : 1)) });
    }
    for (const g of groups) {
      const free = combinadoLegs.has(g[0].idx);
      const label = `${g.map((l) => l.label).join(" + ")}${free ? " (Combinado Cercanías)" : ""}`;
      lines.push({ label, amount: free ? 0 : cercaniasPrice(g.reduce((s, l) => s + l.km, 0)) });
    }
    return { id: c.id, label: c.label, total: cents(lines.reduce((s, l) => s + l.amount, 0)), conditions: c.conditions, lines };
  });
  const anyCer = groups.length > 0;
  const combinadoText = combinadoLegs.size
    ? `Combinado Cercanías incluido: el Cercanías va gratis con tu ${eligible[0].product}.`
    : anyCer && legs.some((l) => l.family !== "CERCANIAS")
      ? `Sin Combinado Cercanías: ${legs.filter((l) => ["AVLO", "AVANT", "REGIONAL"].includes(l.family)).map((l) => l.product).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "este tren"} no lo incluye.`
      : null;
  return { fares, combinadoLegs, combinadoText };
}

type Tier = [op: "gte" | "gt", min: number, pct: number];
const PUNCT: { match: (p: string) => boolean; tiers: Tier[]; text: string }[] = [
  { match: (p) => p === "Avant", tiers: [["gt", 15, 50], ["gt", 30, 100]], text: "50 % con más de 15 min de retraso; 100 % con más de 30 min" },
  { match: (p) => /Regional|Media/.test(p), tiers: [["gt", 30, 25], ["gt", 45, 50], ["gt", 60, 100]], text: "25 % con más de 30 min; 50 % con más de 45; 100 % con más de 60" },
  { match: (p) => p === "AVE Internacional", tiers: [["gt", 30, 25], ["gt", 120, 50]], text: "España–Francia: 25 % con más de 30 min; 50 % con más de 120" },
  { match: () => true, tiers: [["gte", 60, 50], ["gt", 90, 100]], text: "50 % si llega 60 min o más tarde; 100 % con más de 90 min" },
];

/** Punctuality commitment line for a non-Cercanías leg. `delaySec` counts only if it applies at/before the alighting stop. */
export function punctuality(product: string, label: string, delaySec: number | null): string {
  const rule = PUNCT.find((r) => r.match(product))!;
  let pct = 0;
  if (delaySec) for (const [op, min, p] of rule.tiers) if (op === "gte" ? delaySec >= min * 60 : delaySec > min * 60) pct = p;
  const live = delaySec && delaySec > 0 ? ` Hoy va con +${Math.round(delaySec / 60)} min${pct ? `: te correspondería un ${pct} %` : ""}.` : "";
  return `${label}: ${rule.text} (orientativo).${live}`;
}
