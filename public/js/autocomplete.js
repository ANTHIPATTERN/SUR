// Autocompletado accesible (combobox ARIA 1.2) para estaciones + direcciones de Google.
import { searchStations, searchPlaces } from './api.js';
import { esc, icon, uuid } from './util.js';

let seq = 0;

/**
 * @param {HTMLInputElement} input
 * @param {{ getSession: () => string, onSelect?: (item) => void, mapsEnabled?: boolean }} opts
 */
export function attachAutocomplete(input, opts) {
  const id = `ac-${++seq}`;
  const wrap = input.closest('.ac');
  const list = document.createElement('div');
  list.className = 'ac-list';
  list.id = `${id}-list`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Sugerencias');
  list.hidden = true;
  wrap.appendChild(list);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', list.id);
  input.autocomplete = 'off';
  input.spellcheck = false;

  let items = [];        // opciones visibles, en orden
  let active = -1;
  let selected = null;   // { id, label }
  let ctrl = null;
  let timer = null;
  let stations = [];
  let places = [];
  let placesPending = false;
  let lastQuery = '';

  const api = {
    get value() { return selected; },
    set(item) {
      selected = item ? { id: item.id, label: item.label } : null;
      input.value = item ? item.label : '';
      input.dataset.selected = item ? '1' : '';
      close();
    },
    clear() { api.set(null); },
  };

  function open() { list.hidden = false; input.setAttribute('aria-expanded', 'true'); }
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function render() {
    items = [...stations, ...places];
    if (!lastQuery) { close(); return; }
    let h = '';
    if (stations.length) {
      h += `<div class="ac-group" role="presentation">Estaciones</div>`;
      h += stations.map((s, i) => option(s, i)).join('');
    }
    if (places.length || placesPending) {
      h += `<div class="ac-group" role="presentation">Direcciones · Google Maps</div>`;
      h += places.map((p, i) => option(p, stations.length + i)).join('');
      if (placesPending && !places.length) h += `<div class="ac-note" role="presentation">Buscando direcciones…</div>`;
    }
    if (!items.length && !placesPending) h = `<div class="ac-note" role="presentation">Sin resultados para «${esc(lastQuery)}»</div>`;
    list.innerHTML = h;
    if (active >= items.length) active = items.length - 1;
    highlight();
    open();
  }

  function option(it, i) {
    const ic = it.kind === 'place' ? 'pin' : 'station';
    return `<div class="ac-opt" role="option" id="${id}-o${i}" data-i="${i}" aria-selected="false">
      <span class="ac-ic">${icon(ic)}</span>
      <span class="ac-txt"><span class="ac-label">${esc(it.label)}</span>${it.sub ? `<span class="ac-sub">${esc(it.sub)}</span>` : ''}</span>
    </div>`;
  }

  function highlight() {
    list.querySelectorAll('.ac-opt').forEach((el) => {
      const on = Number(el.dataset.i) === active;
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      el.classList.toggle('is-active', on);
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
    if (active >= 0) input.setAttribute('aria-activedescendant', `${id}-o${active}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function choose(i) {
    const it = items[i];
    if (!it) return;
    api.set(it);
    opts.onSelect?.(it);
  }

  async function query(q) {
    ctrl?.abort();
    ctrl = new AbortController();
    const { signal } = ctrl;
    lastQuery = q;
    stations = [];
    places = [];
    active = -1;
    placesPending = opts.mapsEnabled !== false;
    const ps = searchStations(q, signal).then((r) => { if (!signal.aborted) { stations = r; render(); } }).catch(() => {});
    const pp = placesPending
      ? searchPlaces(q, opts.getSession(), signal).then((r) => { if (!signal.aborted) places = r; }).catch(() => {})
          .finally(() => { if (!signal.aborted) { placesPending = false; render(); } })
      : Promise.resolve();
    await Promise.allSettled([ps, pp]);
  }

  input.addEventListener('input', () => {
    if (selected) { selected = null; input.dataset.selected = ''; }
    const q = input.value.trim();
    clearTimeout(timer);
    if (q.length < 2) { ctrl?.abort(); lastQuery = ''; close(); return; }
    timer = setTimeout(() => query(q), 200);
  });

  input.addEventListener('keydown', (e) => {
    const isOpen = !list.hidden;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen && lastQuery) { render(); return; }
      if (items.length) { active = (active + 1) % items.length; highlight(); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) { active = active <= 0 ? items.length - 1 : active - 1; highlight(); }
    } else if (e.key === 'Enter') {
      if (isOpen && items.length) {
        e.preventDefault();
        choose(active >= 0 ? active : 0);
      }
    } else if (e.key === 'Escape') {
      if (isOpen) { e.preventDefault(); close(); }
    } else if (e.key === 'Tab') {
      if (isOpen && active >= 0) choose(active);
      close();
    }
  });

  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('focus', () => { if (!selected && lastQuery && items.length) render(); });

  list.addEventListener('mousedown', (e) => e.preventDefault()); // no perder el foco
  list.addEventListener('click', (e) => {
    const el = e.target.closest('.ac-opt');
    if (el) choose(Number(el.dataset.i));
  });

  return api;
}

export const newSession = uuid;
