// Arranque y router por hash (#/, #/resultados?…, #/viaje/:id, #/tarifa/:id, #/viajero, #/pago, #/billete).
// Las pantallas cambian con View Transitions: desliza hacia delante o hacia atrás según el paso,
// y la tarjeta del viaje «se convierte» en la cabecera del detalle (ver views.js · hero).
import { getMeta, MOCK } from './api.js';
import { homeView, resultsView, detailView, clearHero } from './views.js';
import { fareView, travellerView, payView, ticketView } from './checkout.js';
import { fmtDateTimeIso, fmtDateNum } from './util.js';

const root = document.getElementById('app');
const html = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const canVT = typeof document.startViewTransition === 'function';
if (canVT) html.classList.add('vt');
let meta = null;
let renderSeq = 0;
let lastDepth = null;

const routes = [
  [/^\/?$/, homeView, 'Buscar', 'home', 0],
  [/^\/resultados$/, resultsView, 'Resultados', 'results', 1],
  [/^\/viaje\/([^/]+)$/, detailView, 'Detalle del viaje', 'detail', 2],
  [/^\/tarifa\/([^/]+)$/, fareView, 'Tarifa', 'checkout', 3],
  [/^\/viajero$/, travellerView, 'Viajero', 'checkout', 4],
  [/^\/pago$/, payView, 'Pago', 'checkout', 5],
  [/^\/billete$/, ticketView, 'Billete', 'ticket', 6],
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function render() {
  const seq = ++renderSeq;
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = h.split('?');
  const query = new URLSearchParams(qs);
  let match = null;
  for (const [re, view, title, name, depth] of routes) {
    const m = path.match(re);
    if (m) { match = { view, title, name, depth, params: m.slice(1) }; break; }
  }
  if (!match) { location.replace('#/'); return; }
  document.title = `${match.title} · Enlaza`;

  const dir = lastDepth == null ? 'none' : match.depth > lastDepth ? 'forward' : match.depth < lastDepth ? 'back' : 'same';
  lastDepth = match.depth;

  let viewDone;
  const update = () => {
    window.scrollTo(0, 0);
    root.dataset.view = match.name;
    root.setAttribute('aria-busy', 'true');
    viewDone = (async () => {
      try {
        await match.view(root, { meta, query, params: match.params, isCurrent: () => seq === renderSeq });
      } catch (e) {
        console.error(e);
        root.innerHTML = `<div class="empty card"><h1 tabindex="-1">Algo ha fallado</h1><p>${String(e.message || e).replace(/</g, '&lt;')}</p><a class="btn" href="#/">Volver al inicio</a></div>`;
      }
    })();
    // No congelamos la pantalla mientras se busca: si la vista tarda, la transición sigue con el esqueleto.
    return Promise.race([viewDone, wait(220)]);
  };

  if (canVT && render.initialized && !reduced.matches) {
    html.dataset.nav = document.querySelector('.vt-hero') && (match.name === 'detail' || match.name === 'results') ? 'hero' : dir;
    const vt = document.startViewTransition(update);
    vt.finished.finally(() => { if (seq === renderSeq) { delete html.dataset.nav; clearHero(); } });
    vt.ready.catch(() => {});
  } else {
    update();
    if (!reduced.matches && render.initialized) {
      root.classList.remove('page-enter');
      void root.offsetWidth;
      root.classList.add('page-enter');
    }
  }
  await viewDone;
  if (seq !== renderSeq) return;
  root.removeAttribute('aria-busy');
  // Llevar el foco al título de la pantalla nueva (salvo en la carga inicial de la portada).
  if (render.initialized) root.querySelector('h1')?.focus({ preventScroll: true });
  render.initialized = true;
}

function fillDataDialog() {
  const dlg = document.getElementById('info');
  const set = (sel, txt) => dlg.querySelectorAll(sel).forEach((el) => { el.textContent = txt; });
  set('[data-built]', meta?.builtAt ? fmtDateTimeIso(meta.builtAt) : 'la última actualización');
  if (meta?.dateMin && meta?.dateMax) set('[data-range]', `del ${fmtDateNum(meta.dateMin)} al ${fmtDateNum(meta.dateMax)}`);
}

function setupDialog() {
  const dlg = document.getElementById('info');
  document.querySelectorAll('[data-open-info]').forEach((b) => b.addEventListener('click', () => {
    fillDataDialog();
    dlg.showModal();
  }));
  dlg.querySelectorAll('[data-close-info]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // clic fuera
}

function setupTopbar() {
  const bar = document.querySelector('.topbar');
  const onScroll = () => bar.classList.toggle('is-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

async function init() {
  if (MOCK) document.getElementById('mock-flag').hidden = false;
  setupDialog();
  setupTopbar();
  try {
    meta = await getMeta();
  } catch (e) {
    console.warn('Sin /api/meta', e);
    meta = null;
  }
  window.addEventListener('hashchange', render);
  render();
}

init();
