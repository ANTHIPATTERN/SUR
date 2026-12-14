// Portada, resultados y detalle de viaje.
import { search, ApiError, MOCK } from './api.js';
import { attachAutocomplete, newSession } from './autocomplete.js';
import { state, save, setResults, appendResults, paramsToHash, paramsFromQuery, searchKey, findJourney } from './state.js';
import {
  html, raw, esc, icon, money, fmtDateLong, fmtDateShort, transfersText, plural, lineColor, textOn, productName,
  modeIcon, modeLabel, ALERT_ICONS, ALERT_LABELS, STATUS, todayLocal, busy,
} from './util.js';
import { journeyBar, fitBars, bindFit } from './diagram.js';

const kg = (n) => (typeof n !== 'number' ? '' : n < 0.05 ? '<0,1 kg' : `${n.toLocaleString('es-ES', { maximumFractionDigits: 1 })} kg`);

// =====================================================================
// Portada
// =====================================================================
export function homeView(root, { meta }) {
  const p = state.params;
  const today = meta?.today || todayLocal();
  const clampDate = (d) => {
    if (!d) return today;
    if (meta?.dateMin && d < meta.dateMin) return today;
    if (meta?.dateMax && d > meta.dateMax) return today;
    return d;
  };
  const examples = meta?.examples || [];

  const demoIdx = examples.findIndex((ex) => /Prado/.test(ex.label));
  const swapIco = raw('<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4v16M8 20l-3.5-3.5M8 20l3.5-3.5M16 20V4M16 4l-3.5 3.5M16 4l3.5 3.5"/></svg>');

  root.innerHTML = html`
    <section class="home">
      <div class="home-copy">
        <p class="kicker reveal" style="--d:0">Cercanías + Larga Distancia</p>
        <h1 tabindex="-1" class="display reveal" style="--d:1">Tu viaje en tren,<br><em>de puerta a puerta.</em></h1>
        <p class="lead reveal" style="--d:2">AVE, Avlo, Avant, Alvia, Intercity, Regional y Cercanías en una sola búsqueda y un solo billete. Desde una dirección cualquiera hasta otra.</p>
        ${demoJourney(demoIdx)}
      </div>

      <form class="search reveal" style="--d:2" id="search-form" novalidate>
        <div class="od">
          <span class="od-rail" aria-hidden="true"><i class="od-a"></i><i class="od-line"></i><i class="od-b"></i></span>
          <div class="field ac od-field">
            <label for="f-from">Origen</label>
            <input id="f-from" name="from" type="text" placeholder="Estación o dirección" required autocomplete="off">
          </div>
          <div class="field ac od-field">
            <label for="f-to">Destino</label>
            <input id="f-to" name="to" type="text" placeholder="Estación o dirección" required autocomplete="off">
          </div>
          <button type="button" class="swap" id="swap" aria-label="Intercambiar origen y destino" title="Intercambiar">${swapIco}</button>
        </div>
        <div class="when">
          <div class="field box">
            <label for="f-date">Fecha</label>
            <input id="f-date" name="date" type="date" required value="${clampDate(p?.date)}"
              ${raw(meta?.dateMin ? `min="${esc(meta.dateMin)}"` : '')} ${raw(meta?.dateMax ? `max="${esc(meta.dateMax)}"` : '')}>
          </div>
          <div class="field box">
            <label for="f-time">Salir desde <span class="opt">opcional</span></label>
            <input id="f-time" name="time" type="time" value="${p?.time || ''}">
          </div>
        </div>
        <label class="switch"><input type="checkbox" role="switch" id="f-acc" name="accessible" ${raw(p?.accessible ? 'checked' : '')}><span class="switch-ui" aria-hidden="true"></span> Solo viajes accesibles <span aria-hidden="true">♿</span></label>
        <div class="form-error" id="form-error" role="alert" hidden></div>
        <button class="btn btn-primary btn-lg btn-search" type="submit" id="submit"><span class="btn-label">Buscar trenes</span><span class="btn-arrow" aria-hidden="true">${icon('chev')}</span></button>
        ${meta?.dateMin && meta?.dateMax ? html`<p class="hint">Horarios del ${fmtDateShort(meta.dateMin)} al ${fmtDateShort(meta.dateMax)}</p>` : ''}
      </form>
    </section>

    ${examples.length ? html`
      <section class="examples reveal" style="--d:3" aria-labelledby="ex-title">
        <h2 id="ex-title" class="label">Prueba un ejemplo</h2>
        <ol class="ex-list">
          ${examples.map((ex, i) => {
            const [a, b] = String(ex.label).split(/\s*→\s*/);
            return html`<li><button type="button" class="ex" data-ex="${i}">
              <span class="ex-n">${String(i + 1).padStart(2, '0')}</span>
              <span class="ex-from">${a}</span>
              <span class="ex-line" aria-hidden="true"><i></i></span>
              <span class="ex-to">${b || ''}</span>
              <span class="ex-go" aria-hidden="true">${icon('chev')}</span>
            </button></li>`;
          })}
        </ol>
      </section>` : ''}

    <section class="pitch reveal" style="--d:4">
      <div><span class="pitch-n">01</span><h3>Puerta a puerta</h3><p>Desde una dirección: cómo llegar a la estación (a pie, en bus, metro o bici pública), los trenes y el último tramo.</p></div>
      <div><span class="pitch-n">02</span><h3>Un solo billete</h3><p>Cercanías y Larga Distancia juntos, con el Combinado Cercanías aplicado cuando corresponde.</p></div>
      <div><span class="pitch-n">03</span><h3>En vivo</h3><p>Retrasos, cancelaciones, vías y transbordos en peligro para los viajes de hoy.</p></div>
    </section>
  `;
  fitBars(root);
  bindFit();
  root.querySelector('[data-demo]')?.addEventListener('click', () => root.querySelector(`[data-ex="${demoIdx}"]`)?.click());

  let session = newSession();
  const form = root.querySelector('#search-form');
  const fromIn = root.querySelector('#f-from');
  const toIn = root.querySelector('#f-to');
  const errBox = root.querySelector('#form-error');
  const btn = root.querySelector('#submit');
  const acOpts = { getSession: () => session, mapsEnabled: meta?.maps !== false };
  const acFrom = attachAutocomplete(fromIn, { ...acOpts, onSelect: () => toIn.focus() });
  const acTo = attachAutocomplete(toIn, { ...acOpts, onSelect: () => root.querySelector('#f-date').focus() });
  if (p?.from) acFrom.set(p.from);
  if (p?.to) acTo.set(p.to);

  root.querySelector('#swap').addEventListener('click', (e) => {
    e.currentTarget.classList.toggle('is-flipped');
    root.querySelector('.od').classList.remove('is-swapping');
    void root.querySelector('.od').offsetWidth;
    root.querySelector('.od').classList.add('is-swapping');
    const a = acFrom.value, b = acTo.value;
    const av = fromIn.value, bv = toIn.value;
    acFrom.set(b); acTo.set(a);
    if (!b) fromIn.value = bv;
    if (!a) toIn.value = av;
  });

  const showError = (msg) => { errBox.textContent = msg; errBox.hidden = !msg; };

  async function run(params) {
    showError('');
    btn.disabled = true;
    btn.classList.add('is-loading');
    btn.querySelector('.btn-label').textContent = 'Buscando trenes…';
    busy(true);
    try {
      const res = await search({ from: params.from.id, to: params.to.id, date: params.date, time: params.time, accessible: params.accessible, session });
      setResults(params, res);
      session = newSession();
      location.hash = paramsToHash(params);
    } catch (e) {
      showError(e instanceof ApiError ? e.message : 'No se ha podido buscar. Inténtalo de nuevo.');
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-loading');
      btn.querySelector('.btn-label').textContent = 'Buscar trenes';
      busy(false);
      root.querySelectorAll('.ex.is-loading').forEach((x) => x.classList.remove('is-loading'));
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const from = acFrom.value, to = acTo.value;
    const date = root.querySelector('#f-date').value;
    if (!from) { showError(fromIn.value.trim() ? 'Elige el origen de la lista de sugerencias.' : 'Indica el origen.'); fromIn.focus(); return; }
    if (!to) { showError(toIn.value.trim() ? 'Elige el destino de la lista de sugerencias.' : 'Indica el destino.'); toIn.focus(); return; }
    if (!date) { showError('Indica la fecha del viaje.'); return; }
    run({ from, to, date, time: root.querySelector('#f-time').value, accessible: root.querySelector('#f-acc').checked });
  });

  root.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => {
    if (btn.disabled) return;
    root.querySelectorAll('.ex.is-loading').forEach((x) => x.classList.remove('is-loading'));
    b.classList.add('is-loading');
    const ex = examples[Number(b.dataset.ex)];
    acFrom.set(ex.from); acTo.set(ex.to);
    const dateIn = root.querySelector('#f-date');
    if (!dateIn.value) dateIn.value = today;
    form.requestSubmit();
  }));
}

// Viaje real (Prado → Ciudad de las Artes) dibujado en la portada como muestra de lo que hace la app.
const DEMO = {
  dep: '13:36', arr: '17:04',
  legs: [
    { kind: 'access', mode: 'WALK', dep: '13:36', arr: '13:50', text: '14 min andando' },
    { kind: 'train', product: 'Cercanías', line: 'C4a', color: '#4F5D75', train: '20269', dep: '13:55', arr: '14:08', from: { name: 'Madrid-Atocha Cercanías' }, to: { name: 'Madrid-Chamartín-Clara Campoamor' } },
    { kind: 'transfer', station: 'Madrid-Chamartín-Clara Campoamor', availableMin: 22, text: '22 min para cambiar' },
    { kind: 'train', product: 'AVE', train: '5140', dep: '14:30', arr: '16:34', from: { name: 'Madrid-Chamartín-Clara Campoamor' }, to: { name: 'València-Joaquín Sorolla' } },
    { kind: 'egress', mode: 'TRANSIT', dep: '16:34', arr: '17:04', text: 'Tranvía 10 · 30 min' },
  ],
};

function demoJourney(idx) {
  return html`
    <figure class="demo reveal" style="--d:3">
      <figcaption class="demo-head">
        <span class="label">Así se ve un viaje</span>
        <span class="demo-route">Museo del Prado <span class="muted">→</span> Ciudad de las Artes</span>
      </figcaption>
      ${journeyBar(DEMO, 'sm', { travel: true, loop: true, drawSec: 1.6 })}
      <div class="demo-foot">
        <span>3 h 28 min · 2 trenes</span>
        <span class="co2">${icon('leaf')} 1,3 kg CO₂ <span class="muted">· en coche 36,2 kg</span></span>
        ${idx >= 0 ? html`<button type="button" class="link-arrow" data-demo>Buscarlo ${icon('chev')}</button>` : ''}
      </div>
    </figure>`;
}

// =====================================================================
// Resultados
// =====================================================================
export async function resultsView(root, { query, isCurrent }) {
  const params = paramsFromQuery(query);
  if (!params) { location.replace('#/'); return; }

  if (state.key !== searchKey(params) || !state.response) {
    root.innerHTML = skeleton(params);
    busy(true);
    try {
      const res = await search({ from: params.from.id, to: params.to.id, date: params.date, time: params.time, accessible: params.accessible }).finally(() => busy(false));
      if (!isCurrent()) return;
      setResults(params, res);
    } catch (e) {
      if (!isCurrent()) return;
      root.innerHTML = html`
        <div class="empty card" role="alert">
          <h1 tabindex="-1">No se ha podido buscar</h1>
          <p>${e.message || 'Error inesperado.'}</p>
          <a class="btn" href="#/">Cambiar la búsqueda</a>
        </div>`;
      return;
    }
  }
  renderResults(root);
}

function skeleton(params) {
  return html`
    <div class="results-head">
      <a class="back" href="#/">${icon('back')} Cambiar búsqueda</a>
      <h1 tabindex="-1" class="route-title"><span>${params.from.label}</span><span class="arrow" aria-hidden="true">→</span><span>${params.to.label}</span></h1>
      <p class="results-sub" role="status"><span class="searching"><span class="spinner"></span> Calculando trenes, accesos y tiempo real…</span></p>
    </div>
    <ul class="journeys" aria-hidden="true">
      ${[0, 1, 2, 3].map((i) => html`<li class="jcard skel" style="--i:${i}"><div class="jcard-link">
        <div class="jc-top"><span class="sk sk-t"></span><span class="sk sk-p"></span></div>
        <span class="sk sk-bar"></span>
        <div class="jc-meta"><span class="sk sk-s"></span><span class="sk sk-s"></span></div>
      </div></li>`)}
    </ul>`;
}

// ---------- Tarjeta → detalle (elemento compartido en la transición) ----------
let heroId = null;
const HERO = [['.jcard', 'j-card'], ['.jbar', 'j-bar'], ['.jc-times', 'j-times']];
const DETAIL_HERO = [['.summary', 'j-card'], ['.summary .jbar', 'j-bar'], ['.detail-times', 'j-times']];
function nameHero(scope, map) {
  map.forEach(([sel, name]) => {
    const el = scope.matches?.(sel) ? scope : scope.querySelector(sel);
    if (el) { el.style.viewTransitionName = name; el.classList.add('vt-hero'); }
  });
}
/** Quita los nombres de las tarjetas de resultados (el detalle los conserva para volver). */
export function clearHero() {
  document.querySelectorAll('.journeys .vt-hero').forEach((el) => { el.style.viewTransitionName = ''; el.classList.remove('vt-hero'); });
}

function renderResults(root) {
  const { params, response: r } = state;
  const rt = r.realtime;
  root.innerHTML = html`
    <div class="results-head">
      <a class="back" href="#/">${icon('back')} Cambiar búsqueda</a>
      <h1 tabindex="-1" class="route-title">
        <span>${params.from.label}</span><span class="arrow" aria-label="a">→</span><span>${params.to.label}</span>
      </h1>
      <p class="results-sub">
        <span class="pill">${fmtDateLong(params.date)}</span>
        ${params.time ? html`<span class="pill">desde las ${params.time}</span>` : ''}
        ${params.accessible ? html`<span class="pill">♿ solo accesibles</span>` : ''}
        ${rt?.used ? html`<span class="pill rt ${rt.stale ? 'rt-stale' : ''}"><span class="rt-dot" aria-hidden="true"></span>Tiempo real ${String(rt.at || '').slice(0, 5)}${rt.stale ? ' (desactualizado)' : ''}</span>` : ''}
        ${rt?.error ? html`<span class="pill warn-text">Tiempo real no disponible</span>` : ''}
        <span class="results-count">${plural(state.journeys.length, 'viaje', 'viajes')}</span>
      </p>
    </div>

    ${(r.car || r.today?.text) ? html`
      <div class="compare">
        ${r.car ? html`<div class="cmp cmp-car">${icon('car')}<div><span class="cmp-k">En coche</span> ${r.car.text}</div></div>` : ''}
        ${r.today?.text ? html`<div class="cmp cmp-today">${icon('info')}<div>${r.today.text}${r.today.kind === 'simulated' ? html` <span class="tag">simulado</span>` : ''}</div></div>` : ''}
      </div>` : ''}

    ${state.journeys.length ? html`
      <ul class="journeys" id="journeys">${state.journeys.map(journeyCard)}</ul>
      <div class="more">
        ${state.nextTime ? html`<button class="btn" id="more">Ver trenes más tarde</button>` : html`<p class="muted">No hay más trenes ese día con estos criterios.</p>`}
        <div class="form-error" id="more-error" role="alert" hidden></div>
      </div>` : html`
      <div class="empty card">
        <p>${r.message || 'No hemos encontrado viajes para esta búsqueda.'}</p>
        <a class="btn" href="#/">Cambiar la búsqueda</a>
      </div>`}
  `;

  fitBars(root);
  bindFit();
  const list = root.querySelector('#journeys');
  list?.addEventListener('click', (e) => {
    const li = e.target.closest('.jcard');
    if (!li) return;
    clearHero();
    heroId = li.dataset.id;
    nameHero(li, HERO);
  });
  if (heroId && list) {
    const li = list.querySelector(`[data-id="${CSS.escape(heroId)}"]`);
    if (li) {
      nameHero(li, HERO);
      li.classList.add('is-return');
      const r = li.getBoundingClientRect();
      if (r.bottom > innerHeight || r.top < 0) li.scrollIntoView({ block: 'center' });
    }
  }
  const more = root.querySelector('#more');
  more?.addEventListener('click', async () => {
    const errBox = root.querySelector('#more-error');
    errBox.hidden = true;
    more.disabled = true;
    more.textContent = 'Cargando…';
    busy(true);
    try {
      const res = await search({ from: params.from.id, to: params.to.id, date: params.date, time: state.nextTime, accessible: params.accessible });
      const fresh = appendResults(res);
      list.insertAdjacentHTML('beforeend', fresh.map((j, i) => String(journeyCard(j, i))).join(''));
      fitBars(list);
      if (fresh.length) list.querySelector(`[data-id="${CSS.escape(fresh[0].id)}"] a`)?.focus();
      if (!state.nextTime) more.replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'No hay más trenes ese día con estos criterios.' }));
      else if (!fresh.length) { errBox.textContent = 'No hay trenes nuevos en este horario.'; errBox.hidden = false; }
    } catch (e) {
      errBox.textContent = e.message || 'No se han podido cargar más trenes.';
      errBox.hidden = false;
    } finally {
      busy(false);
      if (more.isConnected) { more.disabled = false; more.textContent = 'Ver trenes más tarde'; }
    }
  });
}

function statusBadge(j) {
  const s = STATUS[j.status] || STATUS.ok;
  return html`<span class="status ${s.cls}"><span class="st-dot" aria-hidden="true"></span>${j.statusText || s.label}</span>`;
}

function dayOffset(j) {
  if (!j.arrDate || !j.depDate || j.arrDate === j.depDate) return '';
  const diff = Math.round((new Date(j.arrDate) - new Date(j.depDate)) / 86400000);
  return diff > 0 ? html`<sup class="plus-day" title="Llega ${fmtDateShort(j.arrDate)}">+${diff}</sup>` : '';
}

function journeyCard(j, i = 0) {
  const s = STATUS[j.status] || STATUS.ok;
  return html`
  <li class="jcard ${s.cls}" data-id="${j.id}" style="--i:${Math.min(i, 10)}">
    <a href="#/viaje/${encodeURIComponent(j.id)}" class="jcard-link">
      <div class="jc-top">
        <div class="jc-times">
          <span class="t">${j.dep}</span><span class="jc-dash" aria-label="a"></span><span class="t">${j.arr}</span>${dayOffset(j)}
          <span class="jc-dur">${j.durationText}</span>
        </div>
        <div class="jc-price">${j.bookable === false ? html`<span class="muted">No disponible</span>` : html`<span class="muted">desde</span> <strong>${money(j.priceFrom)}</strong>`}</div>
      </div>
      ${journeyBar(j, 'sm')}
      <div class="jc-meta">
        <span class="jc-xf">${transfersText(j.transfers)}</span>
        <span class="co2" title="Emisiones del viaje">${icon('leaf')} ${j.co2Text} CO₂${typeof j.co2SavedPct === 'number' ? html` · <strong>−${j.co2SavedPct} %</strong> vs coche` : ''}</span>
        ${j.accessible ? html`<span class="acc" title="Viaje accesible"><span aria-hidden="true">♿</span> Accesible</span>` : ''}
        ${j.combinado?.applies ? html`<span class="badge badge-comb" title="${j.combinado.text || ''}">Combinado Cercanías</span>` : ''}
        ${j.hasBus ? html`<span class="badge badge-bus">Incluye bus sustitutorio</span>` : ''}
      </div>
      ${j.todayText ? html`<p class="jc-today">${icon('info')} ${j.todayText}</p>` : ''}
      <div class="jc-foot">${statusBadge(j)} <span class="jc-cta">Ver detalle ${icon('chev')}</span></div>
    </a>
  </li>`;
}

// =====================================================================
// Detalle
// =====================================================================
const LD_PRODUCTS = new Set(['AVE', 'Avlo', 'Avant', 'Alvia', 'Intercity', 'Euromed', 'AVE Internacional']);
const fmtKm = (n) => (typeof n === 'number' ? `${n.toLocaleString('es-ES', { maximumFractionDigits: 1 })} km` : '');
const walkUrl = (a, b) => `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(a)}&destination=${encodeURIComponent(b)}&travelmode=walking`;
const bikeWhen = (b) => (b?.live ? (b.at ? `en vivo, ${b.at}` : 'en vivo') : 'disponibilidad de ahora');

function combText(c) {
  const t = String(c?.text || '').replace(/^Combinado Cercan[ií]as incluido:\s*/i, '');
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

function combinadoExplain(c) {
  if (!c) return '';
  return c.applies
    ? 'Con un billete de AVE, AVE Internacional, Euromed, Alvia o Intercity, un trayecto de Cercanías por núcleo va incluido si lo haces desde 4 h antes de la salida hasta 4 h después de la llegada. Lo aplicamos solos: no tienes que hacer nada.'
    : 'El Combinado Cercanías solo incluye el Cercanías con AVE, Alvia, Euromed e Intercity. Con Avlo, Avant o Regional el Cercanías se paga aparte (ya está sumado en el precio).';
}

function co2Compare(j) {
  if (typeof j.co2kg !== 'number' || typeof j.carCo2kg !== 'number' || j.carCo2kg <= 0) return '';
  const w = Math.max(2, Math.min(100, (j.co2kg / j.carCo2kg) * 100));
  return html`
    <div class="co2cmp" role="img" aria-label="CO₂: ${j.co2Text} en este viaje frente a ${kg(j.carCo2kg)} en coche">
      <div class="co2row"><span class="co2k">Este viaje</span><span class="co2bar"><i class="co2-train" style="width:${w.toFixed(1)}%"></i></span><span class="co2v">${j.co2Text}</span></div>
      <div class="co2row"><span class="co2k">En coche</span><span class="co2bar"><i class="co2-car" style="width:100%"></i></span><span class="co2v">${kg(j.carCo2kg)}</span></div>
    </div>`;
}

export function detailView(root, { params: [id] }) {
  const j = findJourney(decodeURIComponent(id));
  if (!j) { notFound(root); return; }
  const back = state.params ? paramsToHash(state.params) : '#/';
  const unit = j.hasBus ? ['tramo', 'tramos'] : ['tren', 'trenes'];

  root.innerHTML = html`
    <a class="back" href="${back}">${icon('back')} Resultados</a>
    <div class="detail-head">
      <h1 tabindex="-1"><span class="detail-times">${j.dep}<span class="jc-dash" aria-label="a"></span>${j.arr}${dayOffset(j)}</span> <span class="dur">${j.durationText}</span></h1>
      <p class="muted">${fmtDateLong(j.depDate)}${state.params ? ` · ${state.params.from.label} → ${state.params.to.label}` : ''}</p>
      <div class="detail-badges">
        ${statusBadge(j)}
        ${j.accessible ? html`<span class="acc"><span aria-hidden="true">♿</span> Accesible</span>` : ''}
        ${j.combinado?.applies ? html`<span class="badge badge-comb">Combinado Cercanías</span>` : ''}
        ${j.hasBus ? html`<span class="badge badge-bus">Incluye bus sustitutorio</span>` : ''}
      </div>
    </div>

    <section class="card summary" aria-label="Resumen del viaje">
      ${journeyBar(j, 'lg', { travel: true })}
      <dl class="kpis">
        <div class="kpi"><dt>Duración</dt><dd>${j.durationText}</dd><dd class="kpi-sub">puerta a puerta</dd></div>
        <div class="kpi"><dt>${unit[1][0].toUpperCase() + unit[1].slice(1)}</dt><dd>${j.trains}</dd><dd class="kpi-sub">${transfersText(j.transfers)}</dd></div>
        <div class="kpi"><dt>Precio desde</dt><dd>${j.bookable === false ? '—' : money(j.priceFrom)}</dd><dd class="kpi-sub">${(j.fares || []).length > 1 ? `${j.fares.length} tarifas` : 'tarifa única'}</dd></div>
        <div class="kpi kpi-co2"><dt>CO₂</dt><dd>${j.co2Text}</dd><dd class="kpi-sub">${typeof j.co2SavedPct === 'number' ? `−${j.co2SavedPct} % frente al coche` : ''}</dd></div>
      </dl>
      ${co2Compare(j)}
    </section>

    ${j.combinado ? html`
      <section class="card info-block comb-block ${j.combinado.applies ? 'is-on' : ''}">
        <h2 class="sm-title">${icon(j.combinado.applies ? 'check' : 'info')} ${j.combinado.applies ? 'Combinado Cercanías incluido' : 'Sin Combinado Cercanías'}</h2>
        ${combText(j.combinado) ? html`<p>${combText(j.combinado)}</p>` : ''}
        <p class="small muted">${combinadoExplain(j.combinado)}</p>
      </section>` : ''}
    ${j.todayText ? html`<p class="today-text">${icon('info')} <span><strong>Frente a la venta actual.</strong> ${j.todayText}</span></p>` : ''}

    <h2 class="tl-title">Paso a paso</h2>
    <ol class="tl">${timeline(j)}</ol>

    ${j.punctuality?.length ? html`
      <section class="card info-block">
        <h2 class="sm-title">${icon('clock')} Compromiso de puntualidad <span class="tag">orientativo</span></h2>
        <ul class="plain">${j.punctuality.map((t) => html`<li>${t}</li>`)}</ul>
      </section>` : ''}

    <div class="sticky-cta">
      <div><span class="muted">desde</span> <strong class="big">${money(j.priceFrom)}</strong></div>
      <a class="btn btn-primary" href="#/tarifa/${encodeURIComponent(j.id)}">Elegir tarifa</a>
    </div>
    ${j.bookable === false ? html`<p class="form-error" role="note">Hay un tramo cancelado: este viaje no se puede comprar.</p>` : ''}
  `;
  fitBars(root);
  bindFit();
  if (heroId === j.id) nameHero(root, DETAIL_HERO);
  root.querySelectorAll('.tl > li').forEach((el, i) => el.style.setProperty('--i', Math.min(i, 14)));
}

function timeCell(real, sched) {
  if (sched && real && sched !== real) return html`<span class="t-real">${real}</span><s class="t-sched" aria-label="programada ${sched}">${sched}</s>`;
  return html`<span class="t-real">${real || ''}</span>`;
}

function timeline(j) {
  const out = [];
  const legs = j.legs || [];
  const trainIdx = legs.map((l, i) => (l.kind === 'train' ? i : -1)).filter((i) => i >= 0);
  const firstT = trainIdx[0], lastT = trainIdx.at(-1);
  const bikes = j.bikesAtStations || {};
  legs.forEach((leg, i) => {
    if (leg.kind === 'access') {
      out.push(html`
        <li class="tl-row tl-place">
          <div class="tl-time"><span class="t-real">${leg.dep}</span></div>
          <div class="tl-node"><span class="node node-end"></span></div>
          <div class="tl-body"><strong>${leg.from}</strong> <span class="muted">· salida</span></div>
        </li>`);
      out.push(moveRow(leg));
    } else if (leg.kind === 'egress') {
      out.push(moveRow(leg));
      out.push(html`
        <li class="tl-row tl-place">
          <div class="tl-time"><span class="t-real">${leg.arr}</span></div>
          <div class="tl-node"><span class="node node-end"></span></div>
          <div class="tl-body"><strong>${leg.to}</strong> <span class="muted">· llegada</span></div>
        </li>`);
    } else if (leg.kind === 'transfer') {
      const next = legs.slice(i + 1).find((l) => l.kind === 'train');
      out.push(transferRow(leg, next));
    } else if (leg.kind === 'train') {
      out.push(trainRows(leg, { bikeFrom: i === firstT ? bikes.first : null, bikeTo: i === lastT ? bikes.last : null }));
    }
  });
  return out;
}

function transferRow(leg, next) {
  const min = leg.minRequiredMin;
  const why = next && LD_PRODUCTS.has(next.product) && !next.isBus
    ? `control de equipajes del ${next.product}`
    : 'tiempo de cambio';
  const moves = leg.toStation && leg.toStation !== leg.station;
  const walk = moves || leg.walkMin > 0;
  return html`
    <li class="tl-row tl-transfer ${leg.risk ? 'is-risk' : ''}">
      <div class="tl-time"></div>
      <div class="tl-node"><span class="rail rail-dot"></span></div>
      <div class="tl-body">
        <div class="xfer">
          ${icon(leg.risk ? 'warn' : 'transfer')}
          <div>
            <strong>${leg.text || `${leg.availableMin} min para cambiar`}</strong>
            <div class="small">${moves ? `De ${leg.station} a ${leg.toStation}` : `En ${leg.station}`}${leg.walkMin > 0 ? ` · ${leg.walkMin} min andando` : ''}</div>
            ${min ? html`<div class="small muted">Mínimo ${min} min: ${why}.${typeof leg.availableMin === 'number' ? ` Tienes ${leg.availableMin} min.` : ''}</div>` : ''}
            ${leg.risk ? html`<div class="small risk-text">Transbordo en peligro: el tren anterior va con retraso.</div>` : ''}
            ${walk ? html`<a class="ext" href="${walkUrl(leg.station, leg.toStation || leg.station)}" target="_blank" rel="noopener">Ver el paseo en Google Maps ${icon('ext')}<span class="sr-only"> (se abre en otra pestaña)</span></a>` : ''}
          </div>
        </div>
      </div>
    </li>`;
}

function bikeBlock(b) {
  return html`
    <ul class="bike-steps">
      ${b.pickup ? html`<li>${icon('pin')} <span>Coge la bici en <strong>${b.pickup.name}</strong>${b.pickup.walkMin ? ` (${b.pickup.walkMin} min andando)` : ''} · <span class="bike-n">${plural(b.pickup.bikes ?? 0, 'bici libre', 'bicis libres')}</span></span></li>` : ''}
      ${b.rideMin ? html`<li>${icon('bike')} <span>${b.rideMin} min en bici</span></li>` : ''}
      ${b.dropoff ? html`<li>${icon('pin')} <span>Déjala en <strong>${b.dropoff.name}</strong>${b.dropoff.walkMin ? ` (${b.dropoff.walkMin} min andando)` : ''} · <span class="bike-n">${plural(b.dropoff.docks ?? 0, 'anclaje libre', 'anclajes libres')}</span></span></li>` : ''}
    </ul>
    <div class="small muted">${b.system} · ${bikeWhen(b)}</div>`;
}

function moveRow(leg) {
  const isBike = leg.mode === 'BIKE' && leg.bike;
  const alt = !isBike && leg.bikeAlt ? leg.bikeAlt : null;
  return html`
    <li class="tl-row tl-move ${isBike ? 'is-bike' : ''}">
      <div class="tl-time"></div>
      <div class="tl-node"><span class="rail rail-walk"></span></div>
      <div class="tl-body">
        <div class="move">
          ${icon(modeIcon(leg.mode))}
          <div>
            <div><strong>${leg.text || `${leg.minutes} min`}</strong></div>
            <div class="muted small">${leg.kind === 'access' ? `Hasta ${leg.to}` : `Desde ${leg.from}`}${leg.km ? ` · ${fmtKm(leg.km)}` : ''}</div>
            ${leg.lines?.length && !leg.lines.every((l) => (leg.text || '').includes(l)) ? html`<div class="lines">${leg.lines.map((l) => html`<span class="line-pill">${l}</span>`)}</div>` : ''}
            ${isBike ? bikeBlock(leg.bike) : ''}
            ${leg.mapsUrl ? html`<a class="ext" href="${leg.mapsUrl}" target="_blank" rel="noopener">Abrir en Google Maps ${icon('ext')}<span class="sr-only"> (se abre en otra pestaña)</span></a>` : ''}
            ${alt ? html`<p class="bike-alt">${icon('bike')} <span>También en bici pública: ${alt.system} · ${alt.minutes ?? alt.rideMin} min${alt.pickup ? ` · coges la bici en «${alt.pickup.name}» (${plural(alt.pickup.bikes ?? 0, 'bici libre', 'bicis libres')})` : ''}${alt.dropoff ? ` y la dejas en «${alt.dropoff.name}»` : ''}${alt.live ? '' : ' (disponibilidad de ahora)'}</span></p>` : ''}
          </div>
        </div>
      </div>
    </li>`;
}

function bikeNear(b, station) {
  if (!b || !(b.bikes > 0)) return '';
  return html`<div class="bike-near">${icon('bike')} <span>Bici pública junto a ${station}: ${b.system} «${b.name}» · ${plural(b.bikes ?? 0, 'bici', 'bicis')}${typeof b.docks === 'number' ? ` · ${plural(b.docks, 'anclaje', 'anclajes')}` : ''}${typeof b.distanceM === 'number' ? ` · ${b.distanceM} m` : ''}${b.live === false || state.response?.query?.isToday === false ? ' (disponibilidad de ahora)' : ''}</span></div>`;
}

function trainRows(leg, { bikeFrom, bikeTo } = {}) {
  const bg = lineColor(leg);
  const fg = textOn(bg);
  const stops = leg.stops || [];
  const alerts = leg.alerts || [];
  const facts = [
    typeof leg.minutes === 'number' ? `${leg.minutes} min` : '',
    leg.km ? fmtKm(leg.km) : '',
    typeof leg.co2kg === 'number' ? `${kg(leg.co2kg)} CO₂` : '',
  ].filter(Boolean).join(' · ');
  return html`
    <li class="tl-train ${leg.canceled ? 'is-canceled' : ''}" style="--line:${bg};--fg:${fg}">
      <div class="tl-row tl-stop">
        <div class="tl-time">${timeCell(leg.dep, leg.depSched)}</div>
        <div class="tl-node"><span class="node"></span></div>
        <div class="tl-body"><strong>${leg.from?.name}</strong>${leg.from?.platform ? html` <span class="platform">Vía ${leg.from.platform}</span>` : ''}${bikeNear(bikeFrom, leg.from?.name)}</div>
      </div>
      <div class="tl-row tl-ride">
        <div class="tl-time"></div>
        <div class="tl-node"><span class="rail rail-line"></span></div>
        <div class="tl-body">
          <div class="ride">
            <div class="ride-head">
              <span class="prod-chip" style="background:${bg};color:${fg}">${leg.isBus ? icon('bus') : icon('train')} ${leg.isBus ? 'Bus sustitutorio' : productName(leg)}</span>
              <span class="ride-label">${leg.isBus ? leg.label : (leg.train ? `${leg.product} ${leg.train}` : leg.label)}</span>
              ${leg.accessible ? html`<span class="acc" title="Accesible"><span aria-hidden="true">♿</span><span class="sr-only">Accesible</span></span>` : ''}
              ${leg.combinado ? html`<span class="badge badge-comb">Combinado: incluido</span>` : ''}
            </div>
            ${leg.headsign ? html`<div class="ride-dir">Dirección <strong>${leg.headsign}</strong>${leg.nucleo ? html` <span class="muted">· Cercanías ${leg.nucleo}</span>` : ''}</div>` : ''}
            ${facts ? html`<div class="ride-facts">${facts}</div>` : ''}
            ${leg.canceled ? html`<div class="live live-canceled">${icon('x')} Cancelado</div>`
              : leg.delayMin > 0 ? html`<div class="live live-delayed">${icon('clock')} +${leg.delayMin} min de retraso</div>` : ''}
            ${leg.live?.text ? html`<div class="live live-${leg.live.state || 'none'}"><span class="rt-dot" aria-hidden="true"></span>En vivo: ${leg.live.text}</div>` : ''}
            ${stops.length ? html`
              <details class="stops">
                <summary>${plural(stops.length, 'parada intermedia', 'paradas intermedias')}${stops.some((s) => s.skipped) ? ` (${stops.filter((s) => s.skipped).length} sin parada hoy)` : ''}</summary>
                <ol>${stops.map((s) => html`<li class="${s.skipped ? 'is-skipped' : ''}"><span class="t-small">${s.time}</span> ${s.name}${s.skipped ? html` <span class="tag">no para hoy</span>` : ''}</li>`)}</ol>
              </details>` : html`<div class="muted small">Sin paradas intermedias</div>`}
            ${alerts.length ? html`
              <ul class="alerts">
                ${alerts.map((a) => html`<li class="alert alert-${a.kind}">${icon(ALERT_ICONS[a.kind] || 'info', ALERT_LABELS[a.kind] || 'Aviso')}<div><strong>${a.station}:</strong> ${a.text}</div></li>`)}
              </ul>` : ''}
          </div>
        </div>
      </div>
      <div class="tl-row tl-stop">
        <div class="tl-time">${timeCell(leg.arr, leg.arrSched)}</div>
        <div class="tl-node"><span class="node"></span></div>
        <div class="tl-body"><strong>${leg.to?.name}</strong>${leg.to?.platform ? html` <span class="platform">Vía ${leg.to.platform}</span>` : ''}${bikeNear(bikeTo, leg.to?.name)}</div>
      </div>
    </li>`;
}

export function notFound(root, msg = 'No encontramos ese viaje. Puede que la búsqueda haya caducado.') {
  root.innerHTML = html`
    <div class="empty card">
      <h1 tabindex="-1">Viaje no disponible</h1>
      <p>${msg}</p>
      <a class="btn" href="${state.params ? paramsToHash(state.params) : '#/'}">Volver a los resultados</a>
    </div>`;
}

export { MOCK, save };
