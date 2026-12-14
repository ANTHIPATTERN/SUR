// Diagrama del viaje como un plano de línea: nodos (puertas y estaciones) unidos por tramos.
// · Trenes: barra del color de la línea con su nombre dentro.
// · A pie / bus / metro / tranvía / bici: línea punteada con un chip (icono + minutos).
// · Transbordos: cápsula con los minutos de cambio (como los intercambiadores de un plano de metro).
// La anchura sigue el tiempo con una escala comprimida (min^0,55) para que los tramos cortos se lean.
// Animación: la línea se dibuja de izquierda a derecha, los nodos aparecen cuando la línea llega y,
// en el detalle y en la portada, un viajero recorre el trayecto parando en cada estación.
// Si el viaje está en curso hoy, un marcador «ahora» indica dónde estás.
import { html, icon, lineColor, textOn, productName, modeLabel, todayLocal } from './util.js';

const toMin = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Convierte "HH:MM" en minutos crecientes (si «retrocede» es que pasa de medianoche). */
function clock() {
  let last = null;
  return (t) => {
    let m = toMin(t);
    if (m == null) return last;
    if (last != null) while (m < last - 60) m += 1440;
    last = Math.max(last ?? m, m);
    return m;
  };
}

/** Nombre corto de estación para etiquetas: «Madrid-Chamartín-Clara Campoamor» → «Chamartín». */
export function shortStation(name = '') {
  let s = String(name).trim();
  const city = /^(Madrid|Val[eè]ncia|Barcelona|Sevilla|M[aá]laga|Bilbao|Zaragoza|C[oó]rdoba|Alicante|Alacant|Valladolid)[-\s]+/i;
  const rest = s.replace(city, '');
  if (rest !== s && rest.length > 6) s = rest;
  s = s.replace(/\s+Cercan[ií]as$/i, '');
  if (s.length > 14 && s.includes('-')) s = s.split('-')[0];
  return s.trim();
}
const shortPlace = (s = '') => {
  const first = String(s).split(',')[0].trim();
  return first.length > 22 ? `${first.slice(0, 20)}…` : first;
};
const durTxt = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

const trainShort = (leg) => {
  if (leg.isBus) return 'Bus';
  if (leg.line) return leg.line;
  return leg.product === 'Media Distancia' ? 'MD' : leg.product || 'Tren';
};
const trainLong = (leg) => {
  if (leg.isBus) return `Bus sustitutorio${leg.line ? ` ${leg.line}` : ''}`;
  return leg.line ? `${leg.product} ${leg.line}` : `${leg.product || 'Tren'}${leg.train ? ` ${leg.train}` : ''}`;
};

function moveIcon(leg) {
  const mode = leg.mode || 'WALK';
  if (mode === 'BIKE' || mode === 'BICYCLE') return 'bike';
  if (mode === 'DRIVE') return 'car';
  if (mode === 'TRANSIT') {
    const t = `${leg.text || ''} ${(leg.lines || []).join(' ')}`;
    if (/tranv|tram/i.test(t)) return 'tram';
    if (/metro/i.test(t)) return 'metro';
    return 'bus';
  }
  return 'walk';
}
function moveLong(leg, min) {
  const mode = leg.mode || 'WALK';
  if (mode === 'TRANSIT') {
    const name = String(leg.text || '').split('·')[0].trim();
    return name && !/min/.test(name) ? `${name} · ${min}′` : `${min}′`;
  }
  if (mode === 'BIKE') return `${leg.bike?.system || 'Bici'} · ${min}′`;
  if (mode === 'DRIVE') return `${min}′ en coche`;
  return `${min}′ a pie`;
}

// ---------------------------------------------------------------------
// Modelo: nodos y tramos alternos
// ---------------------------------------------------------------------
export function buildLine(j) {
  const t = clock();
  const links = [];
  let pendingX = null;
  for (const leg of j.legs || []) {
    if (leg.kind === 'transfer') { pendingX = leg; continue; }
    const a = t(leg.dep), b0 = t(leg.arr);
    if (a == null || b0 == null) continue;
    const b = Math.max(b0, a + 1);
    links.push({ type: 'link', kind: leg.kind === 'train' ? 'train' : 'move', leg, a, b, min: b - a, xfer: pendingX });
    pendingX = null;
  }
  const items = [];
  links.forEach((L, i) => {
    const prev = links[i - 1];
    if (!prev) {
      items.push(L.kind === 'move'
        ? { type: 'node', kind: 'origin', name: shortPlace(L.leg.from), door: true, a: L.a, b: L.a }
        : { type: 'node', kind: 'origin', name: shortStation(L.leg.from?.name), a: L.a, b: L.a });
    } else {
      const dwell = Math.max(0, L.a - prev.b);
      const x = L.xfer;
      let name;
      if (x) name = x.toStation && x.toStation !== x.station ? `${shortStation(x.station)} › ${shortStation(x.toStation)}` : shortStation(x.station);
      else if (L.kind === 'train') name = shortStation(L.leg.from?.name);
      else name = shortStation(prev.leg.to?.name);
      items.push({
        type: 'node', kind: x ? 'xfer' : dwell >= 3 ? 'dwell' : 'stop', name, a: prev.b, b: L.a,
        min: x ? (x.availableMin ?? dwell) : dwell, risk: !!x?.risk, time: L.leg.dep, leg: x,
      });
    }
    items.push(L);
  });
  const last = links.at(-1);
  if (last) {
    items.push(last.kind === 'move'
      ? { type: 'node', kind: 'dest', name: shortPlace(last.leg.to), door: true, a: last.b, b: last.b }
      : { type: 'node', kind: 'dest', name: shortStation(last.leg.to?.name), a: last.b, b: last.b });
  }
  const start = links[0]?.a ?? 0;
  const end = last?.b ?? start;
  return { items, links, start, end };
}

/** Lista simple (compatibilidad): segmentos de tren, movimiento y transbordo. */
export function buildSegments(j) {
  const { items } = buildLine(j);
  return { segs: items.filter((i) => i.type === 'link' || i.kind === 'xfer').map((i) => (i.type === 'link' ? { kind: i.kind, min: i.min, leg: i.leg } : { kind: 'xfer', min: i.min, leg: i.leg })) };
}

const weight = (it) => {
  if (it.type === 'link') return Math.max(1, it.min) ** 0.55;
  if (it.kind === 'xfer') return Math.max(1, it.min) ** 0.55 * 0.8;
  if (it.kind === 'dwell') return Math.max(1, it.min) ** 0.55 * 0.5;
  return 0;
};

function titleOf(it) {
  if (it.type === 'link') {
    if (it.kind === 'train') return `${productName(it.leg)}${it.leg.train ? ` ${it.leg.train}` : ''} · ${it.leg.dep}–${it.leg.arr} · ${it.min} min${it.leg.canceled ? ' · cancelado' : ''}`;
    return `${it.leg.text || `${modeLabel(it.leg.mode)} · ${it.min} min`}`;
  }
  if (it.kind === 'xfer') return `Transbordo en ${it.name}: ${it.min} min${it.risk ? ' · en peligro' : ''}`;
  if (it.kind === 'dwell') return `${it.name}: ${it.min} min de espera`;
  return it.name || '';
}

export function journeyAria(j) {
  const { items } = buildLine(j);
  return items.map((it) => {
    if (it.type === 'link') return it.kind === 'train' ? `${productName(it.leg)} ${it.min} min` : `${modeLabel(it.leg.mode)} ${it.min} min`;
    if (it.kind === 'xfer') return `transbordo en ${it.name} ${it.min} min`;
    return '';
  }).filter(Boolean).join(', ');
}

// ---------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------
/** size: 'sm' (tarjeta) | 'lg' (detalle). opts.travel: un viajero recorre la línea; opts.loop: en bucle. */
export function journeyBar(j, size = 'sm', opts = {}) {
  const { items } = buildLine(j);
  const lg = size === 'lg';
  // Tiempos de dibujo: cada elemento empieza cuando la línea llega a él.
  const D = opts.drawSec ?? (lg ? 1.5 : 0.95);
  const dw = items.map((it) => (it.type === 'node' ? Math.max(weight(it), 0.8) : weight(it)));
  const tot = dw.reduce((s, w) => s + w, 0) || 1;
  let acc = 0;
  const timing = dw.map((w) => { const r = { t: (acc / tot) * D, d: (w / tot) * D }; acc += w; return r; });
  const sec = (n) => `${n.toFixed(3)}s`;
  const isToday = j.depDate ? j.depDate === todayLocal() : false;
  const label = `Esquema del viaje de ${j.dep} a ${j.arr}: ${journeyAria(j)}.`;

  const body = items.map((it, k) => {
    const { t, d } = timing[k];
    const w = weight(it);
    const common = `--t:${sec(t)};--d:${sec(d)}`;
    if (it.type === 'link' && it.kind === 'train') {
      const bg = lineColor(it.leg);
      const fg = textOn(bg);
      const long = lg ? `${trainLong(it.leg)} · ${durTxt(it.min)}` : trainLong(it.leg);
      return html`<span class="jk jk-train ${fg === '#111' ? 'is-light' : ''} ${it.leg.isBus ? 'is-bus' : ''} ${it.leg.canceled ? 'is-canceled' : ''}" style="flex-grow:${w.toFixed(3)};--c:${bg};--fg:${fg};${common}" data-a="${it.a}" data-b="${it.b}" title="${titleOf(it)}"><span class="jk-line"><span class="jk-lbl">${it.leg.isBus ? icon('bus') : ''}<span class="l-long">${long}</span><span class="l-short">${trainShort(it.leg)}</span></span></span></span>`;
    }
    if (it.type === 'link') {
      const mode = (it.leg.mode || 'WALK').toLowerCase();
      return html`<span class="jk jk-move jk-${mode}" style="flex-grow:${w.toFixed(3)};${common}" data-a="${it.a}" data-b="${it.b}" title="${titleOf(it)}"><span class="jk-line"></span><span class="jk-lbl">${icon(moveIcon(it.leg))}<span class="l-long">${moveLong(it.leg, it.min)}</span><span class="l-short">${it.min}′</span></span></span>`;
    }
    const showName = it.name && (!it.door || lg);
    const grow = it.kind === 'xfer' || it.kind === 'dwell' ? `flex-grow:${w.toFixed(3)};` : '';
    return html`<span class="jn jn-${it.kind} ${it.risk ? 'is-risk' : ''}" style="${grow}${common}" data-a="${it.a}" data-b="${it.b}" title="${titleOf(it)}">
      <span class="jn-dot">${it.kind === 'xfer' ? html`<span class="jn-min">${it.min}′</span>` : ''}</span>
      ${showName ? html`<span class="jn-name ${it.kind === 'xfer' ? 'prio-1' : it.door ? 'prio-3' : 'prio-2'}">${it.name}</span>` : ''}
      ${lg && it.time && it.kind !== 'origin' ? html`<span class="jn-time">${it.time}</span>` : ''}
    </span>`;
  });

  return html`
  <div class="jbar jl jl-${size}" role="img" aria-label="${label}" style="--D:${sec(D)}" ${opts.travel ? html`data-travel="${opts.loop ? 'loop' : 'once'}"` : ''} ${isToday ? html`data-today="1"` : ''}>
    <span class="jl-time jl-time-a">${j.dep}</span>
    <div class="jl-main">
      <div class="jl-track">${body}<span class="jl-dot" aria-hidden="true"></span></div>
    </div>
    <span class="jl-time jl-time-b">${j.arr}</span>
  </div>
  <p class="jbar-seq" aria-hidden="true">${seqText(j)}</p>`;
}

/** Secuencia en texto (pantallas estrechas, si la barra no puede enseñar las etiquetas). */
function seqText(j) {
  const out = [];
  for (const l of j.legs || []) {
    if (l.kind === 'train') out.push(trainShort(l));
    else if (l.kind === 'transfer') out.push(`${l.availableMin}′ ${shortStation(l.station)}${l.toStation && l.toStation !== l.station ? ` › ${shortStation(l.toStation)}` : ''}`);
  }
  return out.join(' → ');
}

// ---------------------------------------------------------------------
// Ajuste de etiquetas
// ---------------------------------------------------------------------
/** Elige la etiqueta larga o la corta según quepa, y oculta nombres de estación que se pisan. */
export function fitBars(root = document) {
  root.querySelectorAll('.jl').forEach((bar) => {
    let hidden = false;
    bar.querySelectorAll('.jk').forEach((k) => {
      const lbl = k.querySelector('.jk-lbl');
      if (!lbl) return;
      k.classList.remove('lbl-short', 'lbl-none');
      const room = k.clientWidth - (k.classList.contains('jk-train') ? 6 : 4);
      if (lbl.scrollWidth <= room) return;
      k.classList.add('lbl-short');
      if (lbl.scrollWidth <= room) return;
      k.classList.add('lbl-none');
      if (k.classList.contains('jk-train')) hidden = true;
    });
    bar.classList.toggle('has-hidden', hidden);

    // Nombres de estación: prioridad transbordo > estación > puerta, sin solaparse.
    const track = bar.querySelector('.jl-track');
    const W = track.clientWidth;
    const names = [...track.querySelectorAll('.jn-name')];
    names.forEach((el) => { el.hidden = false; el.style.transform = ''; });
    const placed = [];
    names
      .map((el) => ({ el, prio: el.classList.contains('prio-1') ? 1 : el.classList.contains('prio-2') ? 2 : 3 }))
      .sort((a, b) => a.prio - b.prio)
      .forEach(({ el }) => {
        const node = el.parentElement;
        const center = node.offsetLeft + node.offsetWidth / 2;
        const w = el.offsetWidth;
        if (w > W) { el.hidden = true; return; }
        const left = Math.min(Math.max(center - w / 2, -24), W - w + 24);
        const right = left + w;
        if (placed.some((p) => left < p.right + 8 && right > p.left - 8)) { el.hidden = true; return; }
        el.style.transform = `translateX(${(left - (center - w / 2)).toFixed(1)}px)`;
        placed.push({ left, right });
      });
  });
  startTravel(root);
}

// ---------------------------------------------------------------------
// Viajero y marcador «ahora»
// ---------------------------------------------------------------------
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

function geometry(track) {
  const base = track.getBoundingClientRect().left;
  return [...track.querySelectorAll('.jk, .jn')].map((el) => {
    const r = el.getBoundingClientRect();
    return { el, x0: r.left - base, x1: r.right - base, a: Number(el.dataset.a), b: Number(el.dataset.b), node: el.classList.contains('jn') };
  });
}

/** Posición en px de un minuto del viaje (interpolando dentro del elemento que lo contiene). */
function xAt(geo, m) {
  for (const g of geo) {
    if (m >= g.a && m <= g.b) {
      if (g.b === g.a) return (g.x0 + g.x1) / 2;
      const f = (m - g.a) / (g.b - g.a);
      return g.node ? g.x0 + 6 + f * Math.max(0, g.x1 - g.x0 - 12) : g.x0 + f * (g.x1 - g.x0);
    }
  }
  return null;
}

function colorAt(el) {
  if (el.classList.contains('jk-train')) return getComputedStyle(el).getPropertyValue('--c').trim() || '#0e1719';
  if (el.classList.contains('jk-bike')) return '#2fb58f';
  return '#0e1719';
}

function startTravel(root) {
  root.querySelectorAll('.jl').forEach((bar) => {
    const track = bar.querySelector('.jl-track');
    const dot = bar.querySelector('.jl-dot');
    if (!dot) return;
    dot.getAnimations().forEach((a) => a.cancel());
    bar.classList.remove('is-live');
    const geo = geometry(track);
    if (!geo.length) return;

    // Viaje en curso hoy: el punto se queda donde estás ahora.
    if (bar.dataset.today) {
      const n = nowMin();
      const first = geo[0].a, last = geo.at(-1).b;
      if (n >= first && n <= last) {
        const x = xAt(geo, n);
        if (x != null) {
          bar.classList.add('is-live');
          dot.style.transform = `translateX(${x.toFixed(1)}px)`;
          return;
        }
      }
    }
    if (!bar.dataset.travel || reduced()) return;

    // Recorrido: velocidad constante por los tramos y paradas en las estaciones (más larga en transbordos).
    const SPEED = bar.classList.contains('jl-lg') ? 230 : 150; // px/s
    const frames = [];
    let tm = 0;
    const push = (x, color, extra = {}) => frames.push({ t: tm, x, color, ...extra });
    const g0 = geo[0];
    push((g0.x0 + g0.x1) / 2, '#0e1719', { o: 0 });
    tm += 0.25;
    push((g0.x0 + g0.x1) / 2, '#0e1719', { o: 1 });
    let x = (g0.x0 + g0.x1) / 2;
    geo.slice(1).forEach((g) => {
      if (g.node) {
        const nx0 = g.x1 - g.x0 > 16 ? g.x0 + 6 : (g.x0 + g.x1) / 2;
        const nx1 = g.x1 - g.x0 > 16 ? g.x1 - 6 : nx0;
        const isEnd = g.el.classList.contains('jn-dest');
        tm += Math.abs(nx0 - x) / SPEED; push(nx0, frames.at(-1).color);
        const pause = g.el.classList.contains('jn-xfer') ? 0.55 : g.el.classList.contains('jn-dwell') ? 0.3 : isEnd ? 0.5 : 0.18;
        if (nx1 !== nx0) { tm += pause + (nx1 - nx0) / (SPEED * 2.2); push(nx1, '#0e1719'); } else { tm += pause; push(nx0, frames.at(-1).color); }
        x = nx1;
      } else {
        const c = colorAt(g.el);
        tm += 0.001; push(x, c);
      }
    });
    tm += 0.35; push(x, frames.at(-1).color, { o: 0 });
    const loop = bar.dataset.travel === 'loop';
    if (loop) tm += 1.2, push(x, frames.at(-1).color, { o: 0 });
    const total = tm;
    let o = 0;
    const kf = frames.map((f) => {
      if (f.o != null) o = f.o;
      return { offset: f.t / total, transform: `translateX(${f.x.toFixed(1)}px)`, opacity: o, boxShadow: `0 0 0 3px ${f.color}, 0 0 0 7px color-mix(in srgb, ${f.color} 22%, transparent)`, easing: 'cubic-bezier(.45,0,.4,1)' };
    });
    const delay = (parseFloat(getComputedStyle(bar).getPropertyValue('--D')) || 1) * 1000 + (bar.closest('.demo') ? 700 : 350);
    dot.animate(kf, { duration: total * 1000, delay: dot.dataset.started ? 0 : delay, iterations: loop ? Infinity : 1, fill: 'both' });
    dot.dataset.started = '1';
  });
}

let resizeBound = false;
export function bindFit() {
  if (resizeBound) return;
  resizeBound = true;
  let t;
  let w = innerWidth;
  window.addEventListener('resize', () => {
    if (innerWidth === w) return;
    w = innerWidth;
    clearTimeout(t);
    t = setTimeout(() => fitBars(), 150);
  });
}
