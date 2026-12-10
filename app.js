'use strict';

/* =========================================================
   Agenda de Estudios — datos en localStorage, sin dependencias
   ========================================================= */

const STORAGE_KEY = 'agenda-estudios-v1';
const TYPES = {
  clase:     { label: 'Clase',     plural: 'Clases',      icon: '🎓' },
  actividad: { label: 'Actividad', plural: 'Actividades', icon: '📝' },
  test:      { label: 'Test',      plural: 'Tests',       icon: '🧪' },
};
const PALETTE = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626', '#db2777', '#7c3aed', '#2563eb', '#65a30d', '#ea580c'];
const DAYS_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const HOUR_PX = 48;
const CAL_VIEWS = [['day', 'Día'], ['week', 'Semana'], ['month', 'Mes']];

/* ---------- Estado ---------- */
const CFG = window.AGENDA_CONFIG || {};
const REMOTE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);   // ¿Supabase configurado?
let sb = null;      // cliente de Supabase
let user = null;    // usuario con sesión iniciada
let state = { subjects: [], events: [] };
const ui = {
  view: localStorage.getItem(STORAGE_KEY + ':view') || 'dashboard',
  // si había guardada una vista que ya no existe (p. ej. 'workweek'), se usa la semanal
  calView: CAL_VIEWS.some(([k]) => k === localStorage.getItem(STORAGE_KEY + ':calView')) ? localStorage.getItem(STORAGE_KEY + ':calView') : 'week',
  calDate: today(),
  hidden: new Set(),
  subjectId: null,
  showPast: false,
  scrollTop: null,
};

function loadLocal() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (s && Array.isArray(s.subjects) && Array.isArray(s.events)) return s;
  } catch { /* datos corruptos: empezar de cero */ }
  return { subjects: [], events: [] };
}
function saveLocal() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }

// UUID v4 (Supabase usa uuid como clave primaria)
const uid = () => crypto.randomUUID?.() ??
  '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

/* ---------- Utilidades de fecha ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
function today() { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
const startOfWeek = d => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));
const toMin = t => { const [h, m] = (t || '00:00').split(':').map(Number); return h * 60 + m; };
const evStart = e => { const d = parseYmd(e.date); d.setMinutes(toMin(e.start)); return d; };
const evEnd = e => { const d = parseYmd(e.date); d.setMinutes(Math.max(toMin(e.end), toMin(e.start))); return d; };
const sortByStart = (a, b) => evStart(a) - evStart(b);
const daysBetween = (a, b) => Math.round((parseYmd(ymd(b)) - parseYmd(ymd(a))) / 86400000);
const fmt = (d, opts) => d.toLocaleDateString('es-ES', opts);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const subjectOf = id => state.subjects.find(s => s.id === id);
const colorOf = e => subjectOf(e.subjectId)?.color || '#94a3b8';
const subjName = e => subjectOf(e.subjectId)?.name || 'Sin asignatura';

function relLabel(e) {
  const now = new Date();
  if (evStart(e) <= now && evEnd(e) >= now) return ['Ahora', 'now'];
  const n = daysBetween(now, parseYmd(e.date));
  if (n === 0) return ['Hoy', 'soon'];
  if (n === 1) return ['Mañana', 'soon'];
  return [`En ${n} días`, n <= 3 ? 'soon' : ''];
}

function upcoming(limit) {
  const now = new Date();
  return state.events
    .filter(e => !e.done && evEnd(e) >= now)
    .sort(sortByStart)
    .slice(0, limit);
}

/* =========================================================
   Render
   ========================================================= */
function renderAll() {
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === ui.view));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + ui.view));
  renderDashboard();
  renderCalendar();
  renderSubjects();
}

/* ---------- Dashboard ---------- */
function renderDashboard() {
  const el = $('#view-dashboard');
  const now = new Date();
  const greeting = now.getHours() < 13 ? 'Buenos días' : now.getHours() < 20 ? 'Buenas tardes' : 'Buenas noches';

  if (!state.subjects.length) {
    el.innerHTML = `
      <header class="view-header"><div><h1>${greeting} 👋</h1>
        <p class="subtitle">${cap(fmt(now, { weekday: 'long', day: 'numeric', month: 'long' }))}</p></div></header>
      <div class="card empty">
        <h2 style="justify-content:center">Empieza creando tus asignaturas</h2>
        <p>Después podrás añadir clases, actividades y tests a cada una.</p>
        <button class="btn primary" data-action="new-subject">+ Nueva asignatura</button>
        <button class="btn" data-action="load-demo">Cargar datos de ejemplo</button>
      </div>`;
    return;
  }

  const next = upcoming(5);
  const ws = startOfWeek(now), we = addDays(ws, 7);
  const thisWeek = state.events.filter(e => { const s = evStart(e); return s >= ws && s < we; });
  const count = t => thisWeek.filter(e => e.type === t).length;

  el.innerHTML = `
    <header class="view-header">
      <div><h1>${greeting} 👋</h1>
        <p class="subtitle">${cap(fmt(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</p></div>
      <button class="btn primary" data-action="new-event">+ Nuevo evento</button>
    </header>
    <div class="dash-grid">
      <div class="card">
        <h2>⏰ Próximos 5 eventos <button class="link" data-action="nav" data-view="calendar">Ver calendario →</button></h2>
        ${next.length ? `<ul class="upcoming">${next.map(upcomingItem).join('')}</ul>`
          : `<div class="empty">No tienes eventos pendientes.<br><button class="btn primary" data-action="new-event">+ Crear evento</button></div>`}
      </div>
      <div class="dash-side">
        <div class="card">
          <h2>Esta semana</h2>
          <div class="stats">
            ${Object.entries(TYPES).map(([k, t]) => `<div class="stat"><div class="n">${count(k)}</div><div class="l">${t.icon} ${t.plural}</div></div>`).join('')}
          </div>
        </div>
        <div class="card">
          <h2>Asignaturas <button class="link" data-action="new-subject">+ Añadir</button></h2>
          <ul class="subj-list">
            ${state.subjects.map(s => {
              const pending = state.events.filter(e => e.subjectId === s.id && e.type !== 'clase' && !e.done && evEnd(e) >= now).length;
              return `<li data-action="open-subject" data-id="${s.id}" style="--c:${s.color}"><span class="dot"></span>${esc(s.name)}
                <span class="count">${pending} pendiente${pending === 1 ? '' : 's'}</span></li>`;
            }).join('')}
          </ul>
        </div>
      </div>
    </div>`;
}

function upcomingItem(e) {
  const d = parseYmd(e.date);
  const [rel, cls] = relLabel(e);
  const t = TYPES[e.type];
  return `<li class="up-item" style="--c:${colorOf(e)}" data-action="edit-event" data-id="${e.id}">
    <div class="up-date"><div class="d">${d.getDate()}</div><div class="m">${fmt(d, { month: 'short' }).replace('.', '')}</div></div>
    <div>
      <div class="type-tag">${t.icon} ${t.label}</div>
      <div class="up-title">${esc(e.title)}</div>
      <div class="up-meta">${esc(subjName(e))} · ${cap(fmt(d, { weekday: 'long' }))} · ${e.start}–${e.end}</div>
    </div>
    <span class="badge ${cls}">${rel}</span>
  </li>`;
}

/* ---------- Calendario ---------- */
function visibleDays() {
  const d = ui.calDate;
  if (ui.calView === 'day') return [d];
  const ws = startOfWeek(d);
  return Array.from({ length: 7 }, (_, i) => addDays(ws, i));
}

function calTitle() {
  const d = ui.calDate;
  if (ui.calView === 'day') return fmt(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (ui.calView === 'month') return fmt(d, { month: 'long', year: 'numeric' });
  const days = visibleDays(), a = days[0], b = days[days.length - 1];
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()} – ${b.getDate()} ${fmt(b, { month: 'long', year: 'numeric' })}`
    : `${a.getDate()} ${fmt(a, { month: 'short' })} – ${b.getDate()} ${fmt(b, { month: 'short', year: 'numeric' })}`;
}

const visibleEvents = () => state.events.filter(e => !ui.hidden.has(e.subjectId));

function renderCalendar() {
  const el = $('#view-calendar');
  el.innerHTML = `
    <header class="view-header">
      <div class="cal-nav">
        <button class="icon-btn" data-action="cal-prev" title="Anterior">‹</button>
        <button class="btn" data-action="cal-today">Hoy</button>
        <button class="icon-btn" data-action="cal-next" title="Siguiente">›</button>
        <h1>${cap(calTitle())}</h1>
      </div>
      <div class="segmented">
        ${CAL_VIEWS.map(([k, l]) => `<button class="${ui.calView === k ? 'active' : ''}" data-action="cal-view" data-v="${k}">${l}</button>`).join('')}
      </div>
    </header>
    ${state.subjects.length ? `<div class="cal-filters">
      ${state.subjects.map(s => `<button class="chip ${ui.hidden.has(s.id) ? 'off' : ''}" style="--c:${s.color}" data-action="toggle-filter" data-id="${s.id}" title="Mostrar/ocultar">
        <span class="dot"></span>${esc(s.name)}</button>`).join('')}
    </div>` : ''}
    <div class="cal-wrap">${ui.calView === 'month' ? monthHTML() : gridHTML(visibleDays())}</div>`;

  const sc = $('.tg-scroll', el);
  if (sc) {
    sc.scrollTop = ui.scrollTop ?? 7.5 * HOUR_PX;
    sc.addEventListener('scroll', () => { ui.scrollTop = sc.scrollTop; });
  }
}

function gridHTML(days) {
  const todayStr = ymd(new Date());
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const evs = visibleEvents();
  const hours = Array.from({ length: 24 }, (_, h) => h);

  return `
    <div class="tg-head" style="--cols:${days.length}">
      <div></div>
      ${days.map(d => `<div class="tg-dayhead ${ymd(d) === todayStr ? 'today' : ''}" data-action="cal-goto-day" data-date="${ymd(d)}">
        <span>${DAYS_SHORT[(d.getDay() + 6) % 7]}</span><strong>${d.getDate()}</strong></div>`).join('')}
    </div>
    <div class="tg-scroll">
      <div class="tg-grid" style="--cols:${days.length}">
        <div class="tg-times">${hours.map(h => `<div class="tg-time">${pad(h)}:00</div>`).join('')}</div>
        ${days.map(d => {
          const ds = ymd(d);
          const dayEvents = layoutDay(evs.filter(e => e.date === ds));
          return `<div class="tg-col ${ds === todayStr ? 'today' : ''}">
            ${hours.map(h => `<div class="tg-slot" data-action="new-event" data-date="${ds}" data-time="${pad(h)}:00"></div>`).join('')}
            ${dayEvents.map(eventBlock).join('')}
            ${ds === todayStr ? `<div class="now-line" style="top:${nowMin / 60 * HOUR_PX}px"></div>` : ''}
          </div>`;
        }).join('')}
      </div>
    </div>`;
}

/* Reparte en columnas los eventos que se solapan dentro de un mismo día */
function layoutDay(evs) {
  const items = evs.map(e => {
    const s = toMin(e.start);
    return { e, s, en: Math.max(toMin(e.end), s + 30) };
  }).sort((a, b) => a.s - b.s || b.en - a.en);

  const out = [];
  let cluster = [], cols = [], clusterEnd = -1;
  const flush = () => { cluster.forEach(it => (it.n = cols.length)); out.push(...cluster); cluster = []; cols = []; };

  for (const it of items) {
    if (cluster.length && it.s >= clusterEnd) { flush(); clusterEnd = -1; }
    let c = cols.findIndex(end => end <= it.s);
    if (c === -1) { c = cols.length; cols.push(it.en); } else cols[c] = it.en;
    it.col = c;
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.en);
  }
  if (cluster.length) flush();
  return out;
}

function eventBlock({ e, s, en, col, n }) {
  const top = s / 60 * HOUR_PX;
  const height = Math.max((en - s) / 60 * HOUR_PX - 2, 20);
  const t = TYPES[e.type];
  return `<div class="tg-event type-${e.type} ${e.done ? 'done' : ''}" data-action="edit-event" data-id="${e.id}"
    style="--c:${colorOf(e)};top:${top}px;height:${height}px;left:calc(${col / n * 100}% + 2px);width:calc(${100 / n}% - 4px)"
    title="${esc(`${t.label}: ${e.title}\n${subjName(e)} · ${e.start}–${e.end}`)}">
    <b>${t.icon} ${esc(e.title)}</b>
    <small>${e.start}–${e.end} · ${esc(subjName(e))}</small>
  </div>`;
}

function monthHTML() {
  const d = ui.calDate;
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const start = startOfWeek(first);
  const todayStr = ymd(new Date());
  const evs = visibleEvents().sort(sortByStart);
  const MAX = 3;

  const cells = Array.from({ length: 42 }, (_, i) => {
    const day = addDays(start, i);
    const ds = ymd(day);
    const list = evs.filter(e => e.date === ds);
    return `<div class="m-cell ${day.getMonth() !== d.getMonth() ? 'muted' : ''} ${ds === todayStr ? 'today' : ''}"
        data-action="new-event" data-date="${ds}" data-time="09:00">
      <button class="m-daynum" data-action="cal-goto-day" data-date="${ds}">${day.getDate()}</button>
      ${list.slice(0, MAX).map(e => `<div class="m-chip ${e.done ? 'done' : ''}" style="--c:${colorOf(e)}" data-action="edit-event" data-id="${e.id}" title="${esc(subjName(e))}">
        <span class="dot"></span><span class="t">${e.start}</span><span>${TYPES[e.type].icon} ${esc(e.title)}</span></div>`).join('')}
      ${list.length > MAX ? `<button class="m-more" data-action="cal-goto-day" data-date="${ds}">+${list.length - MAX} más</button>` : ''}
    </div>`;
  }).join('');

  return `<div class="m-head">${DAYS_SHORT.map(n => `<div>${n}</div>`).join('')}</div><div class="m-grid">${cells}</div>`;
}

/* ---------- Asignaturas ---------- */
function renderSubjects() {
  const el = $('#view-subjects');
  const subj = ui.subjectId && subjectOf(ui.subjectId);
  if (!subj) { ui.subjectId = null; el.innerHTML = subjectsListHTML(); return; }
  el.innerHTML = subjectDetailHTML(subj);
}

function subjectsListHTML() {
  const now = new Date();
  return `
    <header class="view-header">
      <div><h1>Asignaturas</h1><p class="subtitle">Pulsa en una asignatura para ver sus clases, actividades y tests.</p></div>
      <button class="btn primary" data-action="new-subject">+ Nueva asignatura</button>
    </header>
    ${state.subjects.length ? `<div class="subj-grid">${state.subjects.map(s => {
      const evs = state.events.filter(e => e.subjectId === s.id);
      const fut = evs.filter(e => evEnd(e) >= now && !e.done).sort(sortByStart);
      const c = t => fut.filter(e => e.type === t).length;
      const nx = fut[0];
      return `<div class="card subj-card" style="--c:${s.color}" data-action="open-subject" data-id="${s.id}">
        <h3>${esc(s.name)}</h3>
        <div class="info">${[s.teacher, s.room].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="counts">${Object.entries(TYPES).map(([k, t]) => `<span>${t.icon} ${c(k)} ${t.plural.toLowerCase()}</span>`).join('')}</div>
        <div class="next">${nx ? `Próximo: <b>${esc(nx.title)}</b> · ${fmt(parseYmd(nx.date), { weekday: 'short', day: 'numeric', month: 'short' })} ${nx.start}` : 'Sin eventos próximos'}</div>
      </div>`;
    }).join('')}</div>`
    : `<div class="card empty">Aún no tienes asignaturas.<br>
        <button class="btn primary" data-action="new-subject">+ Nueva asignatura</button>
        <button class="btn" data-action="load-demo">Cargar datos de ejemplo</button></div>`}`;
}

function subjectDetailHTML(s) {
  const now = new Date();
  const evs = state.events.filter(e => e.subjectId === s.id).sort(sortByStart);
  const isPast = e => evEnd(e) < now;
  const filt = list => ui.showPast ? list : list.filter(e => !isPast(e) || (e.type !== 'clase' && !e.done));

  const row = e => {
    const d = parseYmd(e.date);
    return `<li class="ev-row ${isPast(e) ? 'past' : ''} ${e.done ? 'done' : ''}" data-action="edit-event" data-id="${e.id}">
      ${e.type !== 'clase' ? `<input type="checkbox" data-action="toggle-done" data-id="${e.id}" ${e.done ? 'checked' : ''} title="Marcar como completado">` : ''}
      <span class="ev-row-date">${fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
      <span class="ev-row-title">${esc(e.title)}</span>
      <span class="ev-row-date" style="min-width:0">${e.start}</span>
    </li>`;
  };
  const col = (type, body) => `
    <div class="card">
      <div class="col-head"><h2>${TYPES[type].icon} ${TYPES[type].plural}</h2>
        <button class="btn small" data-action="new-event" data-type="${type}" data-subject="${s.id}">+ Añadir</button></div>
      ${body || `<div class="empty">Nada por aquí todavía.</div>`}
    </div>`;

  const clases = filt(evs.filter(e => e.type === 'clase'));
  const acts = filt(evs.filter(e => e.type === 'actividad'));
  const tests = filt(evs.filter(e => e.type === 'test'));
  const byTopic = {};
  tests.forEach(t => (byTopic[t.topic || 'Sin tema'] ??= []).push(t));

  return `
    <header class="view-header">
      <div class="subj-header" style="--c:${s.color}">
        <button class="icon-btn" data-action="back-subjects" title="Volver">‹</button>
        <span class="color-bar"></span>
        <div><h1>${esc(s.name)}</h1><p class="subtitle">${[s.teacher, s.room].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</p></div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <label class="check"><input type="checkbox" data-action="toggle-past" ${ui.showPast ? 'checked' : ''}> Mostrar pasados</label>
        <button class="btn" data-action="edit-subject" data-id="${s.id}">Editar</button>
        <button class="btn danger ghost" data-action="delete-subject" data-id="${s.id}">Eliminar</button>
      </div>
    </header>
    <div class="detail-cols">
      ${col('clase', clases.length ? `<ul class="ev-list">${clases.map(row).join('')}</ul>` : '')}
      ${col('actividad', acts.length ? `<ul class="ev-list">${acts.map(row).join('')}</ul>` : '')}
      ${col('test', Object.keys(byTopic).length ? Object.entries(byTopic).map(([topic, list]) =>
        `<div class="topic-group"><h4>${esc(topic)}</h4><ul class="ev-list">${list.map(row).join('')}</ul></div>`).join('') : '')}
    </div>`;
}

/* =========================================================
   Modales
   ========================================================= */
const eventModal = $('#event-modal');
const eventForm = $('#event-form');
const subjectModal = $('#subject-modal');
const subjectForm = $('#subject-form');
let editingEventId = null;
let editingSubjectId = null;
let pickedColor = PALETTE[0];

function openEventModal({ id, date, time, type, subjectId } = {}) {
  if (!state.subjects.length) {
    alertDialog({ title: 'Primero crea una asignatura', icon: '📖',
      message: 'Los eventos (clases, actividades y tests) van siempre asociados a una asignatura.',
      okText: 'Crear asignatura' }).then(r => { if (r.choice === 'ok') openSubjectModal(); });
    return;
  }
  const ev = id ? state.events.find(e => e.id === id) : null;
  editingEventId = ev ? ev.id : null;
  const f = eventForm.elements;

  f.subjectId.innerHTML = state.subjects.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  $('#event-modal-title').textContent = ev ? 'Editar evento' : 'Nuevo evento';
  $('#event-delete').classList.toggle('hidden', !ev);
  $('#event-error').textContent = '';

  const start = time || '09:00';
  const endMin = Math.min(toMin(start) + 60, 23 * 60 + 59);
  const data = ev || {
    type: type || 'clase',
    subjectId: subjectId || (ui.view === 'subjects' && ui.subjectId) || state.subjects[0].id,
    title: '', topic: '', notes: '', done: false,
    date: date || ymd(ui.view === 'calendar' ? ui.calDate : today()),
    start, end: `${pad(Math.floor(endMin / 60))}:${pad(endMin % 60)}`,
  };

  f.type.value = data.type;
  f.subjectId.value = data.subjectId;
  f.title.value = data.title;
  f.topic.value = data.topic || '';
  f.date.value = data.date;
  f.start.value = data.start;
  f.end.value = data.end;
  f.notes.value = data.notes || '';
  f.done.checked = !!data.done;
  f.repeatUntil.value = '';
  syncEventFormFields();
  eventModal.showModal();
}

function syncEventFormFields() {
  const type = eventForm.elements.type.value;
  eventForm.querySelectorAll('[data-only]').forEach(n => n.classList.toggle('hidden', !n.dataset.only.split(' ').includes(type)));
  eventForm.querySelector('[data-only-new]').classList.toggle('hidden', !!editingEventId);
}

eventForm.addEventListener('change', e => { if (e.target.name === 'type') syncEventFormFields(); });

eventForm.addEventListener('submit', e => {
  e.preventDefault();
  const f = eventForm.elements;
  const err = $('#event-error');
  const type = f.type.value;
  const subj = subjectOf(f.subjectId.value);

  if (toMin(f.end.value) <= toMin(f.start.value)) { err.textContent = 'La hora de fin debe ser posterior a la de inicio.'; return; }
  if (f.repeatUntil.value && f.repeatUntil.value < f.date.value) { err.textContent = 'La fecha de repetición debe ser posterior a la fecha del evento.'; return; }

  const topic = type === 'test' ? f.topic.value.trim() : '';
  let title = f.title.value.trim();
  if (!title) {
    title = type === 'clase' ? `Clase de ${subj.name}`
      : type === 'test' ? (topic ? `Test: ${topic}` : `Test de ${subj.name}`)
      : `Actividad de ${subj.name}`;
  }
  const base = {
    type, subjectId: subj.id, title, topic,
    start: f.start.value, end: f.end.value,
    notes: f.notes.value.trim(),
    done: type !== 'clase' && f.done.checked,
  };

  let changed;
  if (editingEventId) {
    const ev = state.events.find(x => x.id === editingEventId);
    Object.assign(ev, base, { date: f.date.value });
    changed = [ev];
  } else if (f.repeatUntil.value) {
    const seriesId = uid();
    changed = [];
    for (let d = parseYmd(f.date.value); ymd(d) <= f.repeatUntil.value; d = addDays(d, 7)) {
      changed.push({ id: uid(), seriesId, ...base, date: ymd(d) });
    }
  } else {
    changed = [{ id: uid(), ...base, date: f.date.value }];
  }
  if (!editingEventId) state.events.push(...changed);
  eventModal.close();
  persist(() => remote.saveEvents(changed));
});

$('#event-delete').addEventListener('click', async () => {
  const ev = state.events.find(x => x.id === editingEventId);
  if (!ev) return;
  const siblings = ev.seriesId ? state.events.filter(x => x.seriesId === ev.seriesId && x.date > ev.date) : [];
  const when = `${fmt(parseYmd(ev.date), { weekday: 'long', day: 'numeric', month: 'long' })}, ${ev.start}–${ev.end}`;
  const { choice } = siblings.length
    ? await askDialog({
        title: 'Eliminar evento repetido', icon: '🗑', danger: true,
        message: `"${ev.title}" (${when}) forma parte de una serie semanal. ¿Qué quieres eliminar?`,
        altText: 'Solo este',
        okText: `Este y los ${siblings.length} siguientes`,
      })
    : await askDialog({
        title: '¿Eliminar evento?', icon: '🗑', danger: true,
        message: `Se eliminará "${ev.title}" (${when}).`,
        okText: 'Eliminar',
      });
  if (!choice) return;
  const remove = new Set([ev.id]);
  if (choice === 'ok') siblings.forEach(x => remove.add(x.id));
  state.events = state.events.filter(x => !remove.has(x.id));
  eventModal.close();
  persist(() => remote.deleteEvents([...remove]));
});

function openSubjectModal(id) {
  const s = id ? subjectOf(id) : null;
  editingSubjectId = s ? s.id : null;
  $('#subject-modal-title').textContent = s ? 'Editar asignatura' : 'Nueva asignatura';
  const f = subjectForm.elements;
  f.name.value = s?.name || '';
  f.teacher.value = s?.teacher || '';
  f.room.value = s?.room || '';
  const used = new Set(state.subjects.map(x => x.color));
  pickedColor = s?.color || PALETTE.find(c => !used.has(c)) || PALETTE[0];
  renderSwatches();
  subjectModal.showModal();
}

function renderSwatches() {
  $('#swatches').innerHTML = PALETTE.map(c =>
    `<button type="button" class="swatch ${c === pickedColor ? 'selected' : ''}" style="--c:${c}" data-color="${c}" aria-label="Color ${c}"></button>`).join('');
}
$('#swatches').addEventListener('click', e => {
  const b = e.target.closest('[data-color]');
  if (b) { pickedColor = b.dataset.color; renderSwatches(); }
});

subjectForm.addEventListener('submit', e => {
  e.preventDefault();
  const f = subjectForm.elements;
  const data = { name: f.name.value.trim(), teacher: f.teacher.value.trim(), room: f.room.value.trim(), color: pickedColor };
  if (!data.name) return;
  let subj;
  if (editingSubjectId) subj = Object.assign(subjectOf(editingSubjectId), data);
  else state.subjects.push(subj = { id: uid(), ...data });
  subjectModal.close();
  persist(() => remote.saveSubjects([subj]));
});

/* ---------- Diálogos con el estilo de la app (sustituyen a alert/confirm/prompt) ---------- */

let dialogQueue = Promise.resolve();   // si se piden dos diálogos a la vez, se muestran uno detrás de otro

/**
 * Muestra el diálogo y devuelve { choice, value }:
 *   choice = 'ok' (botón principal), 'alt' (botón secundario) o '' (Cancelar, Esc o clic fuera)
 *   value  = texto escrito, si se pidió un campo (`input`)
 */
function askDialog(opts) {
  const run = dialogQueue.then(() => showAskDialog(opts));
  dialogQueue = run.catch(() => {});
  return run;
}

function showAskDialog({ title, message = '', okText = 'Aceptar', cancelText = 'Cancelar', altText = '',
                         danger = false, icon = '', input = null }) {
  const dlg = $('#confirm-modal');
  const ok = $('#confirm-ok'), alt = $('#confirm-alt'), cancel = $('#confirm-cancel');
  const field = $('#confirm-field'), inp = $('#confirm-input');

  $('#confirm-title').textContent = title;
  $('#confirm-message').textContent = message;
  $('#confirm-message').classList.toggle('hidden', !message);
  $('#confirm-icon').textContent = icon;
  $('#confirm-icon').classList.toggle('hidden', !icon);
  $('#confirm-icon').classList.toggle('danger', danger);
  cancel.textContent = cancelText || '';
  cancel.classList.toggle('hidden', !cancelText);
  alt.textContent = altText;
  alt.classList.toggle('hidden', !altText);
  ok.textContent = okText;
  ok.className = 'btn ' + (danger ? 'danger-solid' : 'primary');

  field.classList.toggle('hidden', !input);
  inp.value = '';
  inp.required = !!input;
  if (input) {
    $('#confirm-label').textContent = input.label || '';
    inp.type = input.type || 'text';
    inp.minLength = input.minLength || 0;
    inp.autocomplete = input.autocomplete || 'off';
    inp.placeholder = input.placeholder || '';
  }

  dlg.returnValue = '';
  dlg.showModal();
  (input ? inp : ok).focus();
  return new Promise(resolve => dlg.addEventListener('close',
    () => resolve({ choice: dlg.returnValue, value: inp.value }), { once: true }));
}

/** Pregunta sí/no. Devuelve true solo si se pulsa el botón principal. */
const confirmDialog = async opts => (await askDialog(opts)).choice === 'ok';

/** Aviso con un solo botón. */
const alertDialog = opts => askDialog({ okText: 'Entendido', cancelText: '', ...opts });

// Cerrar modales con "Cancelar" o haciendo clic en el fondo
document.querySelectorAll('dialog').forEach(dlg => {
  dlg.addEventListener('click', e => {
    if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  });
});

/* =========================================================
   Acciones (delegación de eventos)
   ========================================================= */
const actions = {
  'nav': d => { ui.view = d.view; localStorage.setItem(STORAGE_KEY + ':view', ui.view); if (d.view === 'subjects') ui.subjectId = null; renderAll(); window.scrollTo(0, 0); },
  'new-event': d => openEventModal({ date: d.date, time: d.time, type: d.type, subjectId: d.subject }),
  'edit-event': d => openEventModal({ id: d.id }),
  'toggle-done': (d, el) => {
    const ev = state.events.find(e => e.id === d.id);
    ev.done = el.checked;
    persist(() => remote.saveEvents([ev]));
  },
  'cal-prev': () => shiftCal(-1),
  'cal-next': () => shiftCal(1),
  'cal-today': () => { ui.calDate = today(); renderCalendar(); },
  'cal-view': d => { ui.calView = d.v; localStorage.setItem(STORAGE_KEY + ':calView', d.v); renderCalendar(); },
  'cal-goto-day': d => { ui.calDate = parseYmd(d.date); ui.calView = 'day'; ui.view = 'calendar'; renderAll(); },
  'toggle-filter': d => { ui.hidden.has(d.id) ? ui.hidden.delete(d.id) : ui.hidden.add(d.id); renderCalendar(); },
  'new-subject': () => openSubjectModal(),
  'edit-subject': d => openSubjectModal(d.id),
  'open-subject': d => { ui.subjectId = d.id; ui.view = 'subjects'; renderAll(); },
  'back-subjects': () => { ui.subjectId = null; renderSubjects(); },
  'toggle-past': (d, el) => { ui.showPast = el.checked; renderSubjects(); },
  'delete-subject': async d => {
    const s = subjectOf(d.id);
    const n = state.events.filter(e => e.subjectId === d.id).length;
    const ok = await confirmDialog({
      title: `¿Eliminar "${s.name}"?`, icon: '🗑', danger: true,
      message: n ? `También se eliminarán sus ${n} eventos (clases, actividades y tests). Esta acción no se puede deshacer.`
                 : 'Esta acción no se puede deshacer.',
      okText: 'Eliminar asignatura',
    });
    if (!ok) return;
    state.subjects = state.subjects.filter(x => x.id !== d.id);
    state.events = state.events.filter(e => e.subjectId !== d.id);
    ui.subjectId = null;
    persist(() => remote.deleteSubject(d.id));
  },
  'load-demo': () => {
    const demo = demoData();
    state.subjects.push(...demo.subjects);
    state.events.push(...demo.events);
    persist(async () => { await remote.saveSubjects(demo.subjects); await remote.saveEvents(demo.events); });
  },
  'migrate': async () => {
    const local = remapIds(loadLocal());
    if (!local.subjects.length) return;
    const go = await confirmDialog({
      title: 'Subir datos de este navegador', icon: '☁',
      message: `Se añadirán a tu cuenta ${local.subjects.length} asignaturas y ${local.events.length} eventos guardados en este navegador.`,
      okText: 'Subir datos',
    });
    if (!go) return;
    state.subjects.push(...local.subjects);
    state.events.push(...local.events);
    const ok = await persist(async () => { await remote.saveSubjects(local.subjects); await remote.saveEvents(local.events); });
    if (ok) {
      localStorage.setItem(STORAGE_KEY + ':migrated', '1');
      updateAccountUI();
      alertDialog({ title: 'Datos subidos', icon: '✓',
        message: 'Tus datos ya están en la nube. La copia local se conserva en este navegador por si acaso.' });
    }
  },
  'logout': async () => {
    const ok = await confirmDialog({
      title: '¿Cerrar sesión?',
      message: `Vas a salir de la cuenta ${user?.email || ''}. Tus datos siguen guardados en la nube y podrás volver a entrar cuando quieras.`,
      okText: 'Cerrar sesión',
      icon: '↩',
      danger: true,
    });
    if (ok) await sb.auth.signOut();
  },
  'export': () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `agenda-estudios-${ymd(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  'import': () => $('#import-file').click(),
};

function shiftCal(dir) {
  const d = new Date(ui.calDate);
  if (ui.calView === 'day') d.setDate(d.getDate() + dir);
  else if (ui.calView === 'month') { d.setDate(1); d.setMonth(d.getMonth() + dir); }
  else d.setDate(d.getDate() + 7 * dir);
  ui.calDate = d;
  renderCalendar();
}

document.addEventListener('click', e => {
  if (e.target.closest('dialog')) return;
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  if (el.dataset.action === 'toggle-done' || el.dataset.action === 'toggle-past') e.stopPropagation();
  actions[el.dataset.action](el.dataset, el);
});

$('#import-file').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.subjects) || !Array.isArray(data.events)) throw new Error('formato');
    const ok = await confirmDialog({
      title: '¿Importar copia?', icon: '⬆', danger: true,
      message: `Se importarán ${data.subjects.length} asignaturas y ${data.events.length} eventos. Los datos actuales se reemplazarán por los de la copia.`,
      okText: 'Reemplazar datos',
    });
    if (!ok) return;
    state = remapIds(data);
    persist(() => remote.replaceAll(state));
  } catch {
    alertDialog({ title: 'Archivo no válido', icon: '⚠', danger: true,
      message: 'El archivo no es una copia válida de la agenda. Usa un archivo creado con "Exportar copia".' });
  }
});

/* ---------- Datos de ejemplo ---------- */
function demoData() {
  const subjects = [
    { id: uid(), name: 'Matemáticas', teacher: 'Prof. García', room: 'Aula 2.1', color: PALETTE[0] },
    { id: uid(), name: 'Historia', teacher: 'Prof. Martín', room: 'Aula 1.4', color: PALETTE[3] },
    { id: uid(), name: 'Programación', teacher: 'Prof. López', room: 'Lab. 3', color: PALETTE[2] },
  ];
  const [mat, his, prog] = subjects;
  const events = [];
  const ws = startOfWeek(today());
  const schedule = [
    [mat, 0, '09:00', '10:30'], [mat, 2, '09:00', '10:30'],
    [his, 1, '11:00', '12:30'], [his, 3, '11:00', '12:30'],
    [prog, 0, '15:00', '17:00'], [prog, 4, '10:00', '12:00'],
  ];
  schedule.forEach(([s, dow, start, end]) => {
    const seriesId = uid();
    for (let w = -1; w < 8; w++) {
      events.push({ id: uid(), seriesId, type: 'clase', subjectId: s.id, title: `Clase de ${s.name}`, topic: '', notes: '', done: false, date: ymd(addDays(ws, w * 7 + dow)), start, end });
    }
  });
  const add = (s, type, offset, start, end, title, topic = '') =>
    events.push({ id: uid(), type, subjectId: s.id, title, topic, notes: '', done: false, date: ymd(addDays(today(), offset)), start, end });
  add(mat, 'actividad', 1, '18:00', '19:00', 'Ejercicios de integrales');
  add(prog, 'actividad', 3, '20:00', '21:00', 'Práctica 4: listas enlazadas');
  add(his, 'actividad', 6, '17:00', '18:00', 'Ensayo sobre la Revolución Francesa');
  add(mat, 'test', 2, '12:00', '13:00', 'Test: Tema 3 – Derivadas', 'Tema 3 – Derivadas');
  add(his, 'test', 8, '11:00', '12:00', 'Test: Tema 5 – Edad Moderna', 'Tema 5 – Edad Moderna');
  add(prog, 'test', 10, '10:00', '11:00', 'Test: Tema 2 – Recursividad', 'Tema 2 – Recursividad');
  add(mat, 'test', 15, '12:00', '13:00', 'Test: Tema 4 – Integrales', 'Tema 4 – Integrales');
  return { subjects, events };
}

/* =========================================================
   Persistencia: modo local (localStorage) o Supabase
   ========================================================= */

/**
 * Aplica un cambio que ya se ha hecho en `state`: repinta al momento y
 * lo guarda (en local, o en Supabase con `remoteOp`). Devuelve true si se guardó.
 */
async function persist(remoteOp) {
  renderAll();
  if (!REMOTE) { saveLocal(); return true; }
  setSync('saving');
  try {
    await remoteOp();
    setSync('ok');
    return true;
  } catch (err) {
    console.error(err);
    setSync('error');
    await alertDialog({ title: 'No se pudo guardar', icon: '⚠', danger: true,
      message: `No se pudo guardar el cambio en la nube (${err.message || err}). Se recargarán los datos del servidor.` });
    await refresh();
    return false;
  }
}

/* Convierte entre el formato de la app y las columnas de la base de datos */
const subjectToRow = s => ({ id: s.id, name: s.name, teacher: s.teacher || '', room: s.room || '', color: s.color });
const subjectFromRow = r => ({ id: r.id, name: r.name, teacher: r.teacher, room: r.room, color: r.color });
const eventToRow = e => ({
  id: e.id, subject_id: e.subjectId, type: e.type, title: e.title, topic: e.topic || '', notes: e.notes || '',
  event_date: e.date, start_time: e.start, end_time: e.end, done: !!e.done, series_id: e.seriesId || null,
});
const eventFromRow = r => ({
  id: r.id, subjectId: r.subject_id, type: r.type, title: r.title, topic: r.topic, notes: r.notes,
  date: r.event_date, start: r.start_time.slice(0, 5), end: r.end_time.slice(0, 5), done: r.done,
  ...(r.series_id ? { seriesId: r.series_id } : {}),
});

const check = ({ error }) => { if (error) throw error; };
const chunks = (arr, n = 500) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

const remote = {
  // Supabase devuelve como máximo 1000 filas por consulta: se pide por páginas
  async fetchAll(table) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(table).select('*').order('created_at').order('id').range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  },
  async loadAll() {
    const [subjects, events] = await Promise.all([this.fetchAll('subjects'), this.fetchAll('events')]);
    return { subjects: subjects.map(subjectFromRow), events: events.map(eventFromRow) };
  },
  async saveSubjects(list) {
    if (list.length) check(await sb.from('subjects').upsert(list.map(subjectToRow)));
  },
  async deleteSubject(id) {   // sus eventos se borran en cascada
    check(await sb.from('subjects').delete().eq('id', id));
  },
  async saveEvents(list) {
    for (const part of chunks(list)) check(await sb.from('events').upsert(part.map(eventToRow)));
  },
  async deleteEvents(ids) {
    for (const part of chunks(ids, 200)) check(await sb.from('events').delete().in('id', part));
  },
  async replaceAll(data) {
    check(await sb.from('subjects').delete().eq('user_id', user.id));
    await this.saveSubjects(data.subjects);
    await this.saveEvents(data.events);
  },
};

/* Da ids nuevos (uuid) a datos importados o locales, manteniendo las relaciones */
function remapIds(data) {
  const subjMap = new Map(), seriesMap = new Map();
  const subjects = data.subjects.filter(s => s && s.name).map(s => {
    const id = uid();
    subjMap.set(s.id, id);
    return { id, name: String(s.name), teacher: s.teacher || '', room: s.room || '', color: s.color || PALETTE[0] };
  });
  const valid = e => e && TYPES[e.type] && subjMap.has(e.subjectId) && /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
    /^\d{2}:\d{2}$/.test(e.start) && /^\d{2}:\d{2}$/.test(e.end) && toMin(e.end) > toMin(e.start);
  const events = data.events.filter(valid).map(e => {
    if (e.seriesId && !seriesMap.has(e.seriesId)) seriesMap.set(e.seriesId, uid());
    return {
      id: uid(), subjectId: subjMap.get(e.subjectId), type: e.type, title: String(e.title || TYPES[e.type].label),
      topic: e.topic || '', notes: e.notes || '', date: e.date, start: e.start, end: e.end, done: !!e.done,
      ...(e.seriesId ? { seriesId: seriesMap.get(e.seriesId) } : {}),
    };
  });
  return { subjects, events };
}

async function refresh() {
  if (!REMOTE || !user) return;
  try {
    state = await remote.loadAll();
    renderAll();
    setSync('ok');
  } catch (err) {
    console.error(err);
    setSync('error');
  }
}

function setSync(status) {
  const el = $('#sync-status');
  el.className = 'sync-status ' + status;
  el.textContent = { saving: '⟳ Guardando…', ok: '✓ Sincronizado', error: '⚠ Error de sincronización' }[status] || '';
}

function updateAccountUI() {
  $('#mode-local').classList.toggle('hidden', REMOTE);
  $('#account').classList.toggle('hidden', !user);
  $('#account-email').textContent = user?.email || '';
  const local = loadLocal();
  const canMigrate = REMOTE && user && local.subjects.length && !localStorage.getItem(STORAGE_KEY + ':migrated');
  $('#migrate-btn').classList.toggle('hidden', !canMigrate);
}

const showLoading = (on, text = 'Cargando tu agenda…') => {
  $('#loading').classList.toggle('hidden', !on);
  $('#loading-text').textContent = text;
};

/* ---------- Pantalla de acceso ---------- */
const authForm = $('#auth-form');
// Dirección a la que vuelven los enlaces de los emails: la página en la que está abierta la app
const authRedirect = () => location.origin + location.pathname.replace(/index\.html$/, '');

/* Mostrar u ocultar el botón para reenviar el email de confirmación */
const showResend = on => $('#auth-resend').classList.toggle('hidden', !on);

/* Lee el error que Supabase añade a la URL cuando un enlace de email falla
   (p. ej. #error=access_denied&error_code=otp_expired&error_description=...) */
function takeUrlAuthError() {
  const params = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1));
  const code = params.get('error_code') || params.get('error');
  if (!code) return null;
  const desc = params.get('error_description') || '';
  history.replaceState(null, '', location.pathname);   // limpia la URL
  if (/otp_expired|expired|invalid/i.test(code + desc))
    return 'El enlace del email ha caducado o ya se había usado. Prueba a iniciar sesión; si te dice que el email no está confirmado, pide un enlace nuevo.';
  return 'No se pudo completar el enlace del email: ' + (desc || code);
}
let authMode = 'login';   // login | signup | reset

function setAuthMode(mode) {
  authMode = mode;
  const texts = {
    login:  ['Inicia sesión para acceder a tu agenda desde cualquier dispositivo.', 'Entrar', '¿No tienes cuenta? Regístrate', 'signup'],
    signup: ['Crea tu cuenta. Te llegará un email para confirmarla.', 'Crear cuenta', '¿Ya tienes cuenta? Inicia sesión', 'login'],
    reset:  ['Te enviaremos un enlace para crear una contraseña nueva.', 'Enviar enlace', 'Volver a iniciar sesión', 'login'],
  }[mode];
  $('#auth-subtitle').textContent = texts[0];
  $('#auth-submit').textContent = texts[1];
  $('#auth-toggle').textContent = texts[2];
  $('#auth-toggle').dataset.authMode = texts[3];
  $('#auth-forgot').classList.toggle('hidden', mode !== 'login');
  $('#auth-password-field').classList.toggle('hidden', mode === 'reset');
  authForm.elements.password.autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $('#auth-error').textContent = '';
  $('#auth-info').textContent = '';
  showResend(false);
}

authForm.addEventListener('click', async e => {
  const b = e.target.closest('[data-auth-mode]');
  if (b) setAuthMode(b.dataset.authMode);
  if (e.target.closest('#auth-resend')) {
    const email = authForm.elements.email.value.trim();
    const err = $('#auth-error'), info = $('#auth-info');
    err.textContent = ''; info.textContent = '';
    if (!email) { err.textContent = 'Escribe tu email para reenviarte el enlace.'; authForm.elements.email.focus(); return; }
    const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: authRedirect() } });
    if (error) err.textContent = authErrorText(error);
    else info.textContent = 'Te hemos enviado un enlace nuevo. Ábrelo desde este mismo dispositivo si puedes.';
  }
});

function authErrorText(err) {
  const m = err?.message || String(err);
  if (/invalid login credentials/i.test(m)) return 'Email o contraseña incorrectos.';
  if (/email not confirmed/i.test(m)) return 'Aún no has confirmado tu email. Revisa tu bandeja de entrada.';
  if (/already registered/i.test(m)) return 'Ya existe una cuenta con ese email. Inicia sesión.';
  if (/password should be at least/i.test(m)) return 'La contraseña debe tener al menos 6 caracteres.';
  if (/rate limit/i.test(m)) return 'Demasiados intentos. Espera unos minutos y vuelve a probar.';
  return m;
}

authForm.addEventListener('submit', async e => {
  e.preventDefault();
  const email = authForm.elements.email.value.trim();
  const password = authForm.elements.password.value;
  const err = $('#auth-error'), info = $('#auth-info'), btn = $('#auth-submit');
  err.textContent = ''; info.textContent = '';
  if (authMode !== 'reset' && password.length < 6) { err.textContent = 'La contraseña debe tener al menos 6 caracteres.'; return; }
  const redirectTo = authRedirect();

  btn.disabled = true;
  try {
    if (authMode === 'login') {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) { showResend(/email not confirmed/i.test(error.message)); throw error; }
      authForm.reset();
      await startSession(data.user);
    } else if (authMode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } });
      if (error) throw error;
      if (data.session) { authForm.reset(); await startSession(data.user); }
      else {
        setAuthMode('login');
        authForm.elements.email.value = email;
        $('#auth-info').textContent = 'Cuenta creada. Abre el enlace del email que te hemos enviado para confirmarla y después inicia sesión aquí.';
        showResend(true);
      }
    } else {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
      info.textContent = 'Si el email existe, recibirás un enlace para cambiar la contraseña.';
    }
  } catch (ex) {
    err.textContent = authErrorText(ex);
  } finally {
    btn.disabled = false;
  }
});

/* ---------- Sesión ---------- */
async function startSession(u) {
  user = u;
  $('#auth-screen').classList.add('hidden');
  showLoading(true);
  await refresh();
  showLoading(false);
  updateAccountUI();
  subscribeRealtime();
}

function endSession() {
  user = null;
  state = { subjects: [], events: [] };
  sb.removeAllChannels();
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  renderAll();
  updateAccountUI();
  setAuthMode('login');
  $('#auth-screen').classList.remove('hidden');
}

// Cambios hechos desde otro dispositivo → recarga (agrupando ráfagas de cambios)
function subscribeRealtime() {
  sb.removeAllChannels();
  let timer;
  const kick = () => { clearTimeout(timer); timer = setTimeout(refresh, 500); };
  sb.channel('agenda-cambios')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'subjects' }, kick)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, kick)
    .subscribe();
}

/* ---------- Arranque ---------- */
async function init() {
  if (!REMOTE) {
    state = loadLocal();
    updateAccountUI();
    renderAll();
    return;
  }

  const urlError = takeUrlAuthError();   // antes de crear el cliente, que también lee la URL
  showLoading(true, 'Conectando…');
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    sb = createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  } catch (err) {
    console.error(err);
    showLoading(true, 'No se pudo conectar con Supabase. Revisa tu conexión a Internet y recarga la página.');
    $('.spinner').classList.add('hidden');
    return;
  }

  sb.auth.onAuthStateChange((event) => {
    // No se debe llamar a Supabase dentro de este callback: se difiere con setTimeout
    if (event === 'SIGNED_OUT') setTimeout(endSession);
    if (event === 'PASSWORD_RECOVERY') setTimeout(async () => {
      const { choice, value: pw } = await askDialog({
        title: 'Nueva contraseña', icon: '🔑',
        message: 'Escribe la contraseña nueva para tu cuenta.',
        input: { label: 'Contraseña (mínimo 6 caracteres)', type: 'password', minLength: 6, autocomplete: 'new-password' },
        okText: 'Guardar contraseña',
      });
      if (choice !== 'ok' || !pw) return;
      const { error } = await sb.auth.updateUser({ password: pw });
      alertDialog(error
        ? { title: 'No se pudo cambiar', icon: '⚠', danger: true, message: authErrorText(error) }
        : { title: 'Contraseña actualizada', icon: '✓', message: 'Ya puedes usar tu nueva contraseña.' });
    });
  });

  const { data: { session } } = await sb.auth.getSession();
  showLoading(false);
  renderAll();
  if (session) await startSession(session.user);
  else {
    setAuthMode('login');
    if (urlError) { $('#auth-error').textContent = urlError; showResend(true); }
    $('#auth-screen').classList.remove('hidden');
  }

  // Al volver a la pestaña (p. ej. en el móvil), trae los últimos cambios
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

init();

// Refresca cada minuto (línea de "ahora" y widget de próximos eventos)
setInterval(() => { if (!document.querySelector('dialog[open]')) renderAll(); }, 60000);

