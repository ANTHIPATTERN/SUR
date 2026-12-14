// Tarifa → Viajero → Pago simulado → Billete.
import { state, save, findJourney, paramsToHash } from './state.js';
import { notFound } from './views.js';
import { html, icon, money, fmtDateLong, fmtDateNum, productName, lineColor, textOn } from './util.js';

const LD_FAMILIES = new Set(['AVE_LD', 'AVLO', 'AVANT']);
const trainLegs = (j) => (j.legs || []).filter((l) => l.kind === 'train');

function steps(current) {
  const names = ['Tarifa', 'Viajero', 'Pago', 'Billete'];
  return html`<ol class="steps" aria-label="Pasos de la compra">${names.map((n, i) =>
    html`<li class="${i < current ? 'done' : i === current ? 'current' : ''}" ${i === current ? html`aria-current="step"` : ''}><span class="n">${i + 1}</span> ${n}</li>`)}</ol>`;
}

function journeySummary(j) {
  return html`
    <div class="mini-summary">
      <div><strong>${j.dep} → ${j.arr}</strong> · ${fmtDateLong(j.depDate)}</div>
      <div class="muted small">${state.params ? `${state.params.from.label} → ${state.params.to.label} · ` : ''}${trainLegs(j).map((l) => (l.isBus ? 'Bus sustitutorio' : productName(l))).join(' + ')}</div>
    </div>`;
}

function currentBooking() {
  const b = state.booking;
  if (!b) return null;
  const j = b.journey || findJourney(b.journeyId);   // the issued ticket survives later searches
  if (!j) return null;
  const fare = (j.fares || []).find((f) => f.id === b.fareId);
  return { b, j, fare };
}

// ---------------------------------------------------------------------
// 1. Tarifa
// ---------------------------------------------------------------------
export function fareView(root, { params: [rawId] }) {
  const j = findJourney(decodeURIComponent(rawId));
  if (!j) { notFound(root); return; }
  const fares = j.fares || [];
  let chosen = state.booking?.journeyId === j.id && fares.some((f) => f.id === state.booking.fareId) ? state.booking.fareId : fares[0]?.id;
  const blocked = j.bookable === false;

  root.innerHTML = html`
    <a class="back" href="#/viaje/${encodeURIComponent(j.id)}">${icon('back')} Detalle del viaje</a>
    ${steps(0)}
    <h1 tabindex="-1">Elige tarifa</h1>
    ${journeySummary(j)}
    <form id="fare-form" class="fares" novalidate>
      <fieldset>
        <legend class="sr-only">Tarifas disponibles</legend>
        ${fares.map((f) => html`
          <label class="fare card">
            <input type="radio" name="fare" value="${f.id}" ${f.id === chosen ? html`checked` : ''} ${blocked ? html`disabled` : ''}>
            <div class="fare-main">
              <div class="fare-top"><span class="fare-name">${f.label}</span><span class="fare-total">${money(f.total)}</span></div>
              ${f.conditions ? html`<p class="small">${f.conditions}</p>` : ''}
              ${f.lines?.length ? html`
                <details class="fare-lines">
                  <summary>Desglose</summary>
                  <ul>${f.lines.map((l) => html`<li><span>${l.label}</span><span>${l.amount === 0 ? 'Incluido' : money(l.amount)}</span></li>`)}</ul>
                </details>` : ''}
            </div>
          </label>`)}
      </fieldset>
      <p class="muted small">Precios simulados para la demostración.</p>
      <div class="sticky-cta">
        <div><span class="muted">Total</span> <strong class="big" id="fare-total">${money(fares.find((f) => f.id === chosen)?.total)}</strong></div>
        <button class="btn btn-primary" type="submit" ${blocked || !fares.length ? html`disabled aria-describedby="block-reason"` : ''}>Continuar</button>
      </div>
      ${blocked ? html`<p class="form-error" id="block-reason">Hay un tramo cancelado: no se puede comprar este viaje.</p>` : ''}
    </form>
  `;

  const form = root.querySelector('#fare-form');
  form.addEventListener('change', (e) => {
    if (e.target.name !== 'fare') return;
    chosen = e.target.value;
    root.querySelector('#fare-total').textContent = money(fares.find((f) => f.id === chosen)?.total);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (blocked || !chosen) return;
    const prev = state.booking;
    state.booking = { journeyId: j.id, journey: j, route: state.params ? `${state.params.from.label} → ${state.params.to.label}` : null, fareId: chosen, traveller: prev?.traveller || null, locator: null, seats: null, paidAt: null };
    save();
    location.hash = '#/viajero';
  });
}

// ---------------------------------------------------------------------
// 2. Viajero
// ---------------------------------------------------------------------
const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';
function validDoc(type, v) {
  v = v.toUpperCase().replace(/[\s-]/g, '');
  if (type === 'DNI') return /^\d{8}[A-Z]$/.test(v) && DNI_LETTERS[Number(v.slice(0, 8)) % 23] === v[8];
  if (type === 'NIE') {
    if (!/^[XYZ]\d{7}[A-Z]$/.test(v)) return false;
    const n = Number('XYZ'.indexOf(v[0]) + v.slice(1, 8));
    return DNI_LETTERS[n % 23] === v[8];
  }
  return /^[A-Z0-9]{5,15}$/.test(v);
}

export function travellerView(root) {
  const cur = currentBooking();
  if (!cur || cur.j.bookable === false) { noBooking(root); return; }
  const t = cur.b.traveller || {};

  root.innerHTML = html`
    <a class="back" href="#/tarifa/${encodeURIComponent(cur.j.id)}">${icon('back')} Tarifa</a>
    ${steps(1)}
    <h1 tabindex="-1">Datos del viajero</h1>
    ${journeySummary(cur.j)}
    <form id="trav-form" class="card form" novalidate>
      <div class="row">
        ${field('t-name', 'Nombre', html`<input id="t-name" name="name" autocomplete="given-name" required value="${t.name || ''}">`)}
        ${field('t-surname', 'Apellidos', html`<input id="t-surname" name="surname" autocomplete="family-name" required value="${t.surname || ''}">`)}
      </div>
      <div class="row row-doc">
        ${field('t-doctype', 'Documento', html`<select id="t-doctype" name="docType">
          ${['DNI', 'NIE', 'Pasaporte'].map((d) => html`<option ${t.docType === d ? html`selected` : ''}>${d}</option>`)}
        </select>`)}
        ${field('t-doc', 'Número de documento', html`<input id="t-doc" name="doc" required autocapitalize="characters" value="${t.doc || ''}" placeholder="12345678Z">`)}
      </div>
      ${field('t-email', 'Email', html`<input id="t-email" name="email" type="email" autocomplete="email" required value="${t.email || ''}" placeholder="nombre@ejemplo.com">`, 'Te enviaríamos aquí el billete (en la demo no se envía nada).')}
      <button class="btn btn-primary btn-lg" type="submit">Continuar al pago</button>
    </form>
  `;

  const form = root.querySelector('#trav-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    Object.keys(d).forEach((k) => { d[k] = String(d[k]).trim(); });
    const errs = {};
    if (d.name.length < 2) errs['t-name'] = 'Escribe el nombre.';
    if (d.surname.length < 2) errs['t-surname'] = 'Escribe los apellidos.';
    if (!d.doc) errs['t-doc'] = 'Escribe el número de documento.';
    else if (!validDoc(d.docType, d.doc)) errs['t-doc'] = d.docType === 'Pasaporte' ? 'Número de pasaporte no válido.' : `El ${d.docType} no es válido: revisa los números y la letra.`;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) errs['t-email'] = 'Escribe un email válido, como nombre@ejemplo.com.';
    showErrors(form, errs);
    if (Object.keys(errs).length) return;
    d.doc = d.doc.toUpperCase().replace(/[\s-]/g, '');
    state.booking.traveller = d;
    save();
    location.hash = '#/pago';
  });
}

function field(id, label, control, hint) {
  return html`<div class="field">
    <label for="${id}">${label}</label>
    ${control}
    ${hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : ''}
    <p class="field-error" id="${id}-err" hidden></p>
  </div>`;
}

function showErrors(form, errs) {
  let first = null;
  form.querySelectorAll('.field-error').forEach((p) => {
    const id = p.id.replace(/-err$/, '');
    const input = form.querySelector(`#${id}`);
    const msg = errs[id];
    p.hidden = !msg;
    p.textContent = msg || '';
    if (input) {
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      const hint = form.querySelector(`#${id}-hint`) ? `${id}-hint` : '';
      input.setAttribute('aria-describedby', [hint, msg ? p.id : ''].filter(Boolean).join(' '));
      if (msg && !first) first = input;
    }
  });
  first?.focus();
}

// ---------------------------------------------------------------------
// 3. Pago simulado
// ---------------------------------------------------------------------
export function payView(root) {
  const cur = currentBooking();
  if (!cur || cur.j.bookable === false) { noBooking(root); return; }
  if (!cur.b.traveller) { location.replace('#/viajero'); return; }
  if (cur.b.locator) {
    root.innerHTML = html`
      ${steps(2)}
      <div class="empty card"><h1 tabindex="-1">Este viaje ya está pagado</h1>
      <p>Localizador <strong class="mono">${cur.b.locator}</strong>.</p>
      <a class="btn btn-primary" href="#/billete">Ver billete</a></div>`;
    return;
  }
  const total = cur.fare?.total;
  const t = cur.b.traveller;

  root.innerHTML = html`
    <a class="back" href="#/viajero">${icon('back')} Viajero</a>
    ${steps(2)}
    <h1 tabindex="-1">Pago</h1>
    ${journeySummary(cur.j)}
    <div class="sim-banner" role="note">${icon('info')} <strong>Pago simulado: no se cobra nada.</strong> Puedes escribir cualquier dato.</div>
    <form id="pay-form" class="card form" novalidate>
      <div class="field">
        <label for="p-holder">Titular de la tarjeta</label>
        <input id="p-holder" autocomplete="off" value="${`${t.name} ${t.surname}`}">
      </div>
      <div class="field">
        <label for="p-num">Número de tarjeta</label>
        <input id="p-num" inputmode="numeric" autocomplete="off" placeholder="0000 0000 0000 0000">
      </div>
      <div class="row">
        <div class="field"><label for="p-exp">Caducidad</label><input id="p-exp" autocomplete="off" placeholder="MM/AA"></div>
        <div class="field"><label for="p-cvc">CVC</label><input id="p-cvc" inputmode="numeric" autocomplete="off" placeholder="123"></div>
      </div>
      <div class="pay-total"><span>Total (${cur.fare?.label || 'tarifa'})</span><strong>${money(total)}</strong></div>
      <button class="btn btn-primary btn-lg" type="submit" id="pay-btn">${icon('lock')} Pagar ${money(total)} (simulado)</button>
    </form>
  `;

  root.querySelector('#pay-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = root.querySelector('#pay-btn');
    btn.disabled = true;
    btn.textContent = 'Procesando pago simulado…';
    setTimeout(() => {
      const locator = makeLocator();
      state.booking.locator = locator;
      state.booking.paidAt = new Date().toISOString();
      state.booking.seats = assignSeats(cur.j, locator);
      save();
      location.hash = '#/billete';
    }, 700);
  });
}

function makeLocator() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function seeded(str) {
  let h = 2166136261;
  for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 10000) / 10000; };
}

function assignSeats(j, locator) {
  const seats = {};
  trainLegs(j).forEach((l, i) => {
    if (!LD_FAMILIES.has(l.fareFamily) || l.isBus) return;
    const r = seeded(`${locator}-${l.train}-${i}`);
    seats[i] = { coach: String(1 + Math.floor(r() * 8)).padStart(2, '0'), seat: `${1 + Math.floor(r() * 18)}${'ABCD'[Math.floor(r() * 4)]}` };
  });
  return seats;
}

// ---------------------------------------------------------------------
// 4. Billete
// ---------------------------------------------------------------------
export function ticketView(root) {
  const cur = currentBooking();
  if (!cur || !cur.b.locator) { noBooking(root); return; }
  const { b, j, fare } = cur;
  const trains = trainLegs(j);

  root.innerHTML = html`
    ${steps(3)}
    <h1 tabindex="-1" class="ok-title">${icon('check')} Billete listo</h1>
    <article class="ticket card" aria-labelledby="tk-title">
      <div class="demo-ribbon" role="note">Billete de demostración sin validez</div>
      <header class="tk-head">
        <div>
          <div class="muted small">Localizador</div>
          <div class="locator mono" id="tk-title">${b.locator}</div>
          <div class="small">${b.traveller.name} ${b.traveller.surname} · ${b.traveller.docType} ${maskDoc(b.traveller.doc)}</div>
          <div class="small muted">${fare?.label || ''} · ${money(fare?.total)}</div>
        </div>
        <div class="qr" id="qr" role="img" aria-label="Código QR del billete ${b.locator}"></div>
      </header>
      <div class="tk-route">
        <strong>${b.route || `${trains[0]?.from?.name} → ${trains.at(-1)?.to?.name}`}</strong>
        <div class="muted small">${fmtDateLong(j.depDate)} · salida ${j.dep} · llegada ${j.arr}${j.arrDate && j.arrDate !== j.depDate ? ` (${fmtDateNum(j.arrDate)})` : ''}</div>
      </div>
      <ol class="tk-legs">
        ${trains.map((l, i) => {
          const bg = lineColor(l);
          const seat = b.seats?.[i];
          return html`<li>
            <span class="prod-chip" style="background:${bg};color:${textOn(bg)}">${l.isBus ? 'Bus sustitutorio' : productName(l)}</span>
            <div class="tk-leg-main">
              <div><strong>${l.depSched || l.dep}</strong> ${l.from?.name} → <strong>${l.arrSched || l.arr}</strong> ${l.to?.name}</div>
              ${l.depSched && l.dep !== l.depSched ? html`<div class="small delayed-note">Horario del billete (programado). Hoy sale a las ${l.dep}, con +${l.delayMin} min.</div>` : ''}
              <div class="muted small">${fmtDateNum(l.depDate || j.depDate)} · ${l.isBus ? l.label : `Tren ${l.train}`}${seat ? ` · Coche ${seat.coach} · Plaza ${seat.seat}` : l.fareFamily === 'CERCANIAS' ? ' · Sin plaza asignada' : ''}${l.combinado ? ' · Combinado' : ''}</div>
            </div>
          </li>`;
        })}
      </ol>
      <p class="small muted">La plaza, el coche, el localizador y el QR son ficticios. ${j.combinado?.applies ? 'Los tramos de Cercanías van incluidos por el Combinado Cercanías.' : ''}</p>
    </article>
    <div class="actions">
      <a class="btn" href="#/" id="new-search">Nueva búsqueda</a>
      ${state.params ? html`<a class="btn btn-ghost" href="${paramsToHash(state.params)}">Volver a los resultados</a>` : ''}
    </div>
  `;

  drawQr(root.querySelector('#qr'), qrPayload(b, j, trains));
}

function maskDoc(d = '') { return d.length > 4 ? `${'•'.repeat(d.length - 4)}${d.slice(-4)}` : d; }

/** Texto ASCII compacto: localizador + cada tren con su fecha real (depDate) y hora. */
function qrPayload(b, j, trains) {
  const ascii = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '');
  const lines = [`ENLAZA DEMO ${b.locator}`, `F:${b.fareId}`];
  trains.forEach((l, i) => {
    const seat = b.seats?.[i];
    lines.push([
      `T${i + 1}`, l.depDate || j.depDate, l.depSched || l.dep, ascii(l.isBus ? `BUS ${l.line || ''}`.trim() : l.product), l.train,
      `${l.from?.id || ''}>${l.to?.id || ''}`, seat ? `${seat.coach}/${seat.seat}` : '',
    ].filter(Boolean).join(' '));
  });
  lines.push('SIN VALIDEZ');
  return lines.join('\n');
}

function drawQr(el, text) {
  if (typeof window.qrcode !== 'function') { el.textContent = 'QR no disponible'; return; }
  const qr = window.qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  el.dataset.payload = text;
}

function noBooking(root) {
  root.innerHTML = html`
    <div class="empty card">
      <h1 tabindex="-1">No hay ninguna compra en curso</h1>
      <p>Busca un viaje y elige una tarifa para continuar.</p>
      <a class="btn btn-primary" href="${state.params ? paramsToHash(state.params) : '#/'}">${state.params ? 'Volver a los resultados' : 'Buscar un viaje'}</a>
    </div>`;
}
