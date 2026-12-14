// Estado de la sesión: última búsqueda, viajes cargados y compra en curso.
// Se guarda en sessionStorage para que recargar o ir atrás/adelante no pierda el flujo.
const KEY = 'enlaza:v1';

function load() {
  try { return JSON.parse(sessionStorage.getItem(KEY)) || null; } catch { return null; }
}

export const state = Object.assign(
  {
    params: null,     // { from:{id,label}, to:{id,label}, date, time, accessible }
    key: null,        // clave de la búsqueda cargada
    response: null,   // última respuesta de /api/search (sin journeys)
    journeys: [],     // viajes acumulados (con «Ver trenes más tarde»)
    nextTime: null,
    booking: null,    // { journeyId, fareId, traveller, locator, seats, paidAt }
  },
  load() || {},
);

export function save() {
  try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sin almacenamiento: seguimos en memoria */ }
}

export const searchKey = (p) => (p ? [p.from?.id, p.to?.id, p.date, p.time || '', p.accessible ? 1 : 0].join('|') : null);

export function paramsToHash(p) {
  const q = new URLSearchParams({ from: p.from.id, fl: p.from.label, to: p.to.id, tl: p.to.label, date: p.date });
  if (p.time) q.set('time', p.time);
  if (p.accessible) q.set('acc', '1');
  return `#/resultados?${q}`;
}

export function paramsFromQuery(q) {
  if (!q.get('from') || !q.get('to') || !q.get('date')) return null;
  return {
    from: { id: q.get('from'), label: q.get('fl') || q.get('from') },
    to: { id: q.get('to'), label: q.get('tl') || q.get('to') },
    date: q.get('date'),
    time: q.get('time') || '',
    accessible: q.get('acc') === '1',
  };
}

export function setResults(params, res) {
  const { journeys = [], ...rest } = res || {};
  state.params = params;
  state.key = searchKey(params);
  state.response = rest;
  state.journeys = journeys;
  state.nextTime = res?.nextTime ?? null;
  save();
}

export function appendResults(res) {
  const seen = new Set(state.journeys.map((j) => j.id));
  const fresh = (res.journeys || []).filter((j) => !seen.has(j.id));
  state.journeys = state.journeys.concat(fresh);
  state.nextTime = res.nextTime ?? null;
  if (res.realtime) state.response.realtime = res.realtime;
  save();
  return fresh;
}

export const findJourney = (id) => state.journeys.find((j) => j.id === id) || null;
