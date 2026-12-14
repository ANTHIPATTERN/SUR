// Utilidades sin dependencias: escape de HTML, formatos en español, iconos y colores.

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Plantilla que escapa las interpolaciones salvo las marcadas con raw(). */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += toHtml(values[i]);
  });
  return new Raw(out);
}
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
function toHtml(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(toHtml).join('');
  return esc(v);
}

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
export const money = (n) => (typeof n === 'number' ? eur.format(n) : '—');

export function parseDate(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export const fmtDateLong = (ymd) =>
  ymd ? parseDate(ymd).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
export const fmtDateShort = (ymd) =>
  ymd ? parseDate(ymd).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
export const fmtDateNum = (ymd) => (ymd ? parseDate(ymd).toLocaleDateString('es-ES') : '');

export function fmtDateTimeIso(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-ES', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const transfersText = (n) => (n === 0 ? 'Directo' : plural(n, 'transbordo', 'transbordos'));

export function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Normaliza para comparar texto sin tildes ni mayúsculas. */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// ---------- Colores de línea ----------
const PRODUCT_COLORS = {
  AVE: '#24323F', Avlo: '#24323F', Avant: '#34495C', Alvia: '#34495C', Intercity: '#34495C', Euromed: '#24323F',
  Regional: '#55606B', 'Media Distancia': '#55606B', Cercanías: '#5F6B76', Rodalies: '#5F6B76',
};
export function lineColor(leg) {
  if (leg.isBus) return '#4A5560';
  const c = leg.color && /^#?[0-9a-f]{6}$/i.test(leg.color) ? (leg.color.startsWith('#') ? leg.color : `#${leg.color}`) : null;
  return c || PRODUCT_COLORS[leg.product] || '#4A5560';
}
export function textOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.4 ? '#111' : '#fff';
}
export function productName(leg) {
  if (leg.isBus) return 'Bus sustitutorio';
  return leg.line ? `${leg.product} ${leg.line}` : leg.product;
}

// ---------- Iconos (SVG en línea, heredan currentColor) ----------
const svg = (body, label) =>
  `<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>${body}</svg>`;
const ICONS = {
  walk: '<circle cx="13" cy="4" r="2"/><path d="M10 22l2-7 3 3v6"/><path d="M8 12l2-4 4 1 2 4 3 1"/><path d="M10 8l-2 6"/>',
  bus: '<rect x="4" y="3" width="16" height="15" rx="2"/><path d="M4 11h16M8 18v3M16 18v3"/><circle cx="8" cy="15" r=".5"/><circle cx="16" cy="15" r=".5"/>',
  car: '<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/><path d="M5 11h14"/>',
  train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l2-4M15 21l-2-4"/><circle cx="9" cy="14" r=".5"/><circle cx="15" cy="14" r=".5"/>',
  transfer: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>',
  leaf: '<path d="M5 19c0-9 5-14 15-14 0 10-5 15-14 15"/><path d="M5 19l7-7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pin: '<path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  x: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  station: '<path d="M3 10l9-6 9 6M5 10v10h14V10M10 20v-6h4v6"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  bike: '<circle cx="5.5" cy="17" r="3.5"/><circle cx="18.5" cy="17" r="3.5"/><path d="M5.5 17l4-8h6l3 8M9.5 9L8 6H6M15.5 9l-3 8h-7"/>',
  tram: '<rect x="6" y="6" width="12" height="11" rx="3"/><path d="M6 12h12M9 21l1.5-4M15 21l-1.5-4M8 3h8M12 3v3"/>',
  metro: '<rect x="5" y="3" width="14" height="14" rx="4"/><path d="M9 13V8l3 3 3-3v5M8 21l2-4M16 21l-2-4"/>',
  wheel: '<circle cx="10" cy="5" r="2"/><path d="M10 8v6h6l2 5"/><path d="M14 14a5 5 0 1 1-7-4"/>',
};
export const icon = (name, label) => raw(svg(ICONS[name] || ICONS.info, label));

export const modeIcon = (mode) => ({ TRANSIT: 'bus', DRIVE: 'car', BIKE: 'bike', BICYCLE: 'bike' })[mode] || 'walk';
export const modeLabel = (mode) => ({ TRANSIT: 'Transporte público', DRIVE: 'En coche', BIKE: 'Bici pública', BICYCLE: 'Bici' })[mode] || 'Andando';

export const ALERT_ICONS = { accesibilidad: 'wheel', incidencia: 'warn', retraso: 'clock', cancelacion: 'x', bus: 'bus', info: 'info' };
export const ALERT_LABELS = { accesibilidad: 'Accesibilidad', incidencia: 'Incidencia', retraso: 'Retraso', cancelacion: 'Cancelación', bus: 'Autobús', info: 'Aviso' };

export const STATUS = {
  ok: { cls: 'st-ok', label: 'En hora' },
  delayed: { cls: 'st-delayed', label: 'Con retraso' },
  risk: { cls: 'st-risk', label: 'Transbordo en peligro' },
  canceled: { cls: 'st-canceled', label: 'Cancelado' },
  scheduled: { cls: 'st-scheduled', label: 'Horario programado' },
};

/** Barra de progreso superior mientras hay una búsqueda en curso. */
let busyN = 0;
export function busy(on) {
  busyN = Math.max(0, busyN + (on ? 1 : -1));
  document.body.classList.toggle('is-busy', busyN > 0);
}
