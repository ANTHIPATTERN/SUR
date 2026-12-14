// Time helpers. Everything in Renfe data is Europe/Madrid local time.
const TZ = "Europe/Madrid";

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export interface LocalNow { date: number; minutes: number; iso: string; epoch: number }

/** Current Madrid local date (YYYYMMDD) and minutes since local midnight. */
export function madridNow(at = Date.now()): LocalNow {
  const p = Object.fromEntries(fmt.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  const date = Number(`${p.year}${p.month}${p.day}`);
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  return { date, minutes, iso: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`, epoch: at };
}

/** Offset of Madrid vs UTC in minutes for a given instant (60 or 120). */
export function madridOffset(at = Date.now()): number {
  const n = madridNow(at);
  const y = Math.floor(n.date / 10000), m = Math.floor(n.date / 100) % 100, d = n.date % 100;
  const asUtc = Date.UTC(y, m - 1, d, Math.floor(n.minutes / 60), n.minutes % 60);
  return Math.round((asUtc - Math.floor(at / 60000) * 60000) / 60000);
}

/** Epoch ms -> minutes since Madrid midnight of `serviceDate` (can be > 1440). */
export function epochToServiceMinutes(epochMs: number, serviceDate: number): number {
  const n = madridNow(epochMs);
  return n.minutes + 1440 * daysBetween(serviceDate, n.date);
}

export function daysBetween(a: number, b: number): number {
  return Math.round((ymdToUtc(b) - ymdToUtc(a)) / 86400000);
}

export function ymdToUtc(d: number): number {
  return Date.UTC(Math.floor(d / 10000), (Math.floor(d / 100) % 100) - 1, d % 100);
}

export function addDays(d: number, n: number): number {
  const t = new Date(ymdToUtc(d) + n * 86400000);
  return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate();
}

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
export function weekday(d: number): string { return WEEKDAYS[new Date(ymdToUtc(d)).getUTCDay()]; }

/** 20261210 -> "2026-12-10" */
export function ymdStr(d: number): string {
  const s = String(d);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** Parse "2026-12-10", "10/12/2026", "hoy", "mañana", "pasado mañana" or a weekday name. */
export function parseDate(input: string | undefined | null, now = madridNow()): number {
  if (!input) return now.date;
  const s = input.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  if (["hoy", "today"].includes(s)) return now.date;
  if (["manana", "tomorrow"].includes(s)) return addDays(now.date, 1);
  if (["pasado manana", "pasado"].includes(s)) return addDays(now.date, 2);
  let m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s);
  if (m) return Number(m[1] + m[2] + m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(s);
  if (m) {
    let y = m[3] ? Number(m[3]) : Math.floor(now.date / 10000);
    if (y < 100) y += 2000;
    let d = y * 10000 + Number(m[2]) * 100 + Number(m[1]);
    if (!m[3] && d < now.date) d += 10000;
    return d;
  }
  const wd = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"].indexOf(s);
  const wdEn = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(s);
  const target = wd >= 0 ? wd : wdEn;
  if (target >= 0) {
    const cur = new Date(ymdToUtc(now.date)).getUTCDay();
    return addDays(now.date, (target - cur + 7) % 7 || 7);
  }
  throw new Error(`Fecha no reconocida: "${input}". Usa AAAA-MM-DD.`);
}

/** Parse "18:00", "18h", "1800", "6pm" -> minutes since midnight. */
export function parseTime(input: string | undefined | null): number | null {
  if (input == null || input === "") return null;
  const s = String(input).trim().toLowerCase();
  if (s === "ahora" || s === "now") return null;
  const m = /^(\d{1,2})(?:[:.h]?(\d{2}))?\s*(am|pm|h)?$/.exec(s);
  if (!m) throw new Error(`Hora no reconocida: "${input}". Usa HH:MM.`);
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  return h * 60 + min;
}

/** minutes -> "HH:MM" (wraps past midnight, adds "+1" marker if > 24h when asked). */
export function hhmm(min: number | null | undefined, markNextDay = false): string {
  if (min == null || Number.isNaN(min)) return "?";
  const m = Math.round(min);
  const day = Math.floor(m / 1440);
  const r = ((m % 1440) + 1440) % 1440;
  const s = `${String(Math.floor(r / 60)).padStart(2, "0")}:${String(r % 60).padStart(2, "0")}`;
  return markNextDay && day > 0 ? `${s} (+${day}d)` : s;
}

export function durationStr(min: number): string {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}
