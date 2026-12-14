// Cliente de la API (docs/API.md). Con ?mock=1 en la URL usa los ficheros de public/mock/.
import { norm } from './util.js';

const qs = new URLSearchParams(location.search);
export const MOCK = qs.has('mock') && qs.get('mock') !== '0';

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function getJson(url, signal) {
  let res;
  try {
    res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError('No hay conexión con el servidor. Inténtalo de nuevo.', 0);
  }
  let body = null;
  try { body = await res.json(); } catch { /* respuesta sin JSON */ }
  if (!res.ok) {
    const msg = (body && body.error) || (res.status === 400 ? 'Revisa los datos de la búsqueda.' : `Error del servidor (${res.status}).`);
    throw new ApiError(msg, res.status);
  }
  return body;
}

const wait = (ms, signal) => new Promise((ok, ko) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); ko(new DOMException('aborted', 'AbortError')); });
});
const mock = (f) => getJson(`mock/${f}`);

export async function getMeta() {
  const m = MOCK ? await mock('meta.json') : await getJson('/api/meta');
  return normalizeMeta(m || {});
}

/** Tolera la forma antigua del servidor (windowStart/windowEnd) mientras se migra al contrato. */
function normalizeMeta(m) {
  const ymd = (s) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s);
  return {
    ...m,
    name: m.name || 'Enlaza',
    dateMin: m.dateMin || ymd(m.windowStart) || null,
    dateMax: m.dateMax || ymd(m.windowEnd) || null,
    examples: Array.isArray(m.examples) ? m.examples : [],
  };
}

export async function searchStations(q, signal) {
  if (MOCK) {
    await wait(80, signal);
    const all = await mock('stations.json');
    const n = norm(q);
    return all.filter((s) => norm(s.label).includes(n)).slice(0, 8);
  }
  const r = await getJson(`/api/stations?q=${encodeURIComponent(q)}`, signal);
  return Array.isArray(r) ? r : [];
}

export async function searchPlaces(q, session, signal) {
  if (MOCK) {
    await wait(350, signal);
    const all = await mock('places.json');
    const words = norm(q).split(/\s+/).filter(Boolean);
    return all.filter((p) => words.every((w) => norm(`${p.label} ${p.sub}`).includes(w))).slice(0, 5);
  }
  const r = await getJson(`/api/places?q=${encodeURIComponent(q)}&session=${encodeURIComponent(session)}`, signal);
  return Array.isArray(r) ? r : [];
}

/** params: { from, to, date, time?, accessible?, session? } */
export async function search(params, signal) {
  if (MOCK) {
    await wait(500, signal);
    if (!params.from || !params.to) throw new ApiError('Indica origen y destino.', 400);
    if (params.from === params.to) throw new ApiError('El origen y el destino son el mismo sitio.', 400);
    if (params.to === 'station:00000') return mock('search-empty.json');
    return mock(params.time && params.time >= '10:42' ? 'search-later.json' : 'search.json');
  }
  const p = new URLSearchParams({ from: params.from, to: params.to, date: params.date });
  if (params.time) p.set('time', params.time);
  if (params.accessible) p.set('accessible', '1');
  if (params.session) p.set('session', params.session);
  return getJson(`/api/search?${p}`, signal);
}
