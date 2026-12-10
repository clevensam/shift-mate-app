/* Shift Mate: roster PDF -> personal shift calendar. Everything is stored on the phone. */
{
const KEY = 'shiftmate.v1';
const TYPES = {
  day:      { label: 'Day shift',   short: 'Day' },
  night:    { label: 'Night shift', short: 'Night' },
  off:      { label: 'Off',         short: 'Off' },
  training: { label: 'Training',    short: 'Training' },
  leave:    { label: 'Leave',       short: 'Leave' },
  other:    { label: 'Other',       short: 'Other' }
};
const PICKABLE = ['day', 'night', 'off', 'training', 'leave'];
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const WD = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const WD_LONG = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

const fresh = () => ({
  v: 1, name: '', person: null, rosters: {}, events: {},
  codes: { DN4: 'day', N04: 'night', A02: 'leave', A04: 'training' },
  hours: { dayStart: '07:00', dayEnd: '16:00', nightStart: '16:00', nightEnd: '07:00' }
});
let memoryStore = null;
function load() {
  try { const raw = localStorage.getItem(KEY); if (raw) return Object.assign(fresh(), JSON.parse(raw)); } catch (e) {}
  return memoryStore ? JSON.parse(memoryStore) : fresh();
}
function save() {
  const raw = JSON.stringify(S);
  try { localStorage.setItem(KEY, raw); } catch (e) { memoryStore = raw; }
}
let S = load();

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const mKey = (y, m) => `${y}-${pad(m + 1)}`;
const dKey = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const ic = (name, cls = 'i') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const now = () => new Date();
const todayParts = () => { const t = now(); return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() }; };
const toMin = t => { const [h, mm] = (t || '0:0').split(':').map(Number); return h * 60 + mm; };
const fmtMin = n => `${pad(Math.floor(((n % 1440) + 1440) % 1440 / 60))}:${pad(((n % 60) + 60) % 60)}`;
const shiftDate = (y, m, d, delta) => { const t = new Date(y, m, d + delta); return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() }; };
const dateLabel = (y, m, d) => `${WD_LONG[new Date(y, m, d).getDay()]} ${d} ${MONTHS[m]}`;
const shortLabel = (y, m, d) => `${WD_LONG[new Date(y, m, d).getDay()].slice(0, 3)} ${d} ${MONTHS[m].slice(0, 3)}`;
const fmtStamp = iso => { const t = new Date(iso); return `${WD_LONG[t.getDay()].slice(0, 3)} ${t.getDate()} ${MONTHS[t.getMonth()].slice(0, 3)}, ${pad(t.getHours())}:${pad(t.getMinutes())}`; };
const uid = () => Math.random().toString(36).slice(2, 10);

function typeOf(y, m, d) {
  const r = S.rosters[mKey(y, m)];
  if (!r || !(d in r.days)) return null;
  const code = r.days[d];
  if (!code) return 'off';
  return S.codes[code] || 'other';
}
function pill(type, text) { return `<span class="pill t-${type}">${ic(type)}${esc(text || TYPES[type].label)}</span>`; }

let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }

// ---------- navigation ----------
let tab = 'calendar';
let cursor = null;             // {y, m} of the calendar being viewed
let flow = null;               // onboarding / upload flow state (not saved)

function go(t) { tab = t; flow = null; render(); $('#view').scrollTop = 0; window.scrollTo(0, 0); }
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) go(b.dataset.tab); });

function render() {
  const has = Object.keys(S.rosters).length > 0;
  const v = $('#view');
  $('#tabs').hidden = !has || !!flow;
  if (flow) v.innerHTML = renderFlow();
  else if (!has) v.innerHTML = renderWelcome();
  else if (tab === 'roster') v.innerHTML = renderRoster();
  else if (tab === 'settings') v.innerHTML = renderSettings();
  else v.innerHTML = renderCalendar();
  for (const b of document.querySelectorAll('#tabs button')) { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
}

// ---------- welcome / upload flow ----------
function renderWelcome() {
  return `<div class="hero"><img class="logo" src="icons/icon.svg" alt=""><div><h1>Shift Mate</h1><p class="mute" style="margin:0">Your roster, as a calendar.</p></div></div>
  <div class="card"><ol class="steps"><li>Type your name as it is on the roster</li><li>Upload the roster PDF</li><li>Check it's your row, and you're done</li></ol>
  <p class="mute small" style="margin:6px 0 0">Everything stays on this phone and works offline.</p></div>
  ${uploadCard()}`;
}
function uploadCard(note) {
  return `<div class="card"><label for="name" style="margin-top:0">Your name on the roster</label>
  <input type="text" id="name" autocomplete="name" placeholder="e.g. Calvin" value="${esc(S.name)}">
  <label>Roster PDF</label>
  <button type="button" class="filebox" data-act="pick-file"><span class="ic">PDF</span><span><b>Choose roster PDF</b><br><span class="mute small">From Downloads, WhatsApp or Files</span></span></button>
  ${note ? `<p class="mute small" style="margin-top:10px">${note}</p>` : ''}
  <div id="upload-msg"></div></div>`;
}

async function readPdf(file) {
  const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
  if (!lib) throw new Error('The PDF reader did not load. Reopen the app and try again.');
  lib.GlobalWorkerOptions.workerSrc = window.PDF_WORKER_SRC || 'vendor/pdf.worker.min.js';
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await lib.getDocument({ data }).promise;
  let rows = [], month = null, year = null, lastErr = null;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = tc.items.map(i => ({ str: i.str, x: i.transform[4], y: vp.height - i.transform[5], w: i.width }));
    try {
      const r = Roster.readItems(items);
      rows = rows.concat(r.rows);
      if (month === null && r.month !== null) { month = r.month; year = r.year; }
    } catch (e) { lastErr = e; }
  }
  if (!rows.length) throw lastErr || new Error('No staff rows were found in this PDF.');
  return { rows, month, year };
}

async function onFile(file) {
  const nameEl = $('#name');
  if (nameEl) S.name = nameEl.value.trim();
  const msg = $('#upload-msg');
  if (!S.name) { if (msg) msg.innerHTML = '<p class="err">Type your name first, then choose the PDF.</p>'; $('#name')?.focus(); return; }
  save();
  if (msg) msg.innerHTML = '<p class="mute small" style="margin-top:10px">Reading the roster…</p>';
  try {
    const res = await readPdf(file);
    const t = todayParts();
    flow = { step: 'pick', file: file.name, rows: res.rows, month: res.month ?? t.m, year: res.year ?? t.y, monthFound: res.month !== null, showAll: false, filter: '' };
    // returning user: same staff number and a good name match -> skip the question
    if (S.person) {
      const same = res.rows.find(r => r.id === S.person.id && Roster.nameScore(S.person.name, r.name) >= 0.8);
      if (same) { choose(same, true); return; }
    }
    render();
  } catch (e) {
    if (msg) msg.innerHTML = `<p class="err">${esc(e.message || 'Could not read this PDF.')}</p>`;
  }
}

function strip(row, y, m) {
  const n = Math.min(14, Object.keys(row.days).length);
  let h = '<div class="strip">';
  for (let d = 1; d <= n; d++) {
    const code = row.days[d];
    const type = !code ? 'off' : (S.codes[code] || 'other');
    h += `<div>${WD[(new Date(y, m, d).getDay() + 6) % 7]} ${d}<span class="t-${type}" title="${TYPES[type].label}">${ic(type)}</span></div>`;
  }
  return h + '</div>';
}

function renderFlow() {
  const f = flow;
  if (f.step === 'pick') {
    const matches = Roster.findName(S.name, f.rows);
    const list = f.showAll ? f.rows.filter(r => !f.filter || r.name.toLowerCase().includes(f.filter.toLowerCase())) : matches.map(x => x.row);
    const monthSel = `<label for="month">Roster month</label><div class="two"><select id="month">${MONTHS.map((n, i) => `<option value="${i}"${i === f.month ? ' selected' : ''}>${n}</option>`).join('')}</select><input type="text" id="year" inputmode="numeric" value="${f.year}"></div>`;
    return `<div class="monthbar"><button type="button" class="iconbtn" data-act="cancel-flow" aria-label="Back">${ic('left')}</button><span class="mute small">${esc(f.file)}</span><span style="width:44px"></span></div>
      <h1>${f.showAll ? 'Find your row' : 'Is this you?'}</h1>
      <p class="mute">Read ${f.rows.length} staff for ${MONTHS[f.month]} ${f.year}. ${f.showAll ? 'Tap your name.' : matches.length ? `Closest ${matches.length === 1 ? 'match' : 'matches'} for “${esc(S.name)}”. Tap yours.` : `No name close to “${esc(S.name)}” was found.`}</p>
      ${f.monthFound ? '' : `<div class="card">${monthSel}</div>`}
      ${f.showAll ? `<input type="text" id="filter" placeholder="Search names" value="${esc(f.filter)}" style="margin-bottom:10px">` : ''}
      ${list.map((r, i) => `<button type="button" class="pick${!f.showAll && i === 0 ? ' best' : ''}" data-act="choose" data-id="${esc(r.id)}" data-name="${esc(r.name)}"><div class="row"><b>${esc(r.name)}</b><span class="mute small">${esc(r.group)}</span></div>${strip(r, f.year, f.month)}</button>`).join('')}
      ${f.showAll ? '' : `<button type="button" class="btn ghost full" data-act="show-all">None of these, show all names</button>`}`;
  }
  if (f.step === 'codes') {
    return `<h1>A few new codes</h1><p class="mute">Your row has ${f.unknown.length === 1 ? 'a code' : 'codes'} the app doesn't know yet. Pick what each one means. You'll only be asked once.</p>
      ${f.unknown.map(c => `<div class="card"><div class="row"><b>“${esc(c)}”</b><span class="mute small">${f.counts[c]} day${f.counts[c] > 1 ? 's' : ''} this month</span></div>
      <div class="choices" data-code="${esc(c)}">${PICKABLE.map(t => `<button type="button" class="t-${t}" data-act="code-choice" data-type="${t}" aria-pressed="${f.answers[c] === t}">${ic(t)}${TYPES[t].short}</button>`).join('')}</div></div>`).join('')}
      <button type="button" class="btn full" data-act="codes-done"${f.unknown.every(c => f.answers[c]) ? '' : ' disabled'}>Save and show my calendar</button>`;
  }
  return '';
}

function choose(row, silent) {
  const f = flow;
  const counts = {};
  for (const c of Object.values(row.days)) if (c && !S.codes[c]) counts[c] = (counts[c] || 0) + 1;
  const unknown = Object.keys(counts);
  f.row = row;
  if (unknown.length) { Object.assign(f, { step: 'codes', unknown, counts, answers: {} }); render(); return; }
  commit(silent);
}

function commit(silent) {
  const f = flow, row = f.row;
  const key = mKey(f.year, f.month);
  const old = S.rosters[key];
  const changed = [];
  if (old && old.person && old.person.id === row.id) for (const d in row.days) if ((old.days[d] || '') !== (row.days[d] || '')) changed.push(+d);
  S.person = { id: row.id, name: row.name, group: row.group };
  S.rosters[key] = {
    file: f.file, syncedAt: new Date().toISOString(), year: f.year, month: f.month,
    person: S.person, days: row.days, changed: old ? changed : [],
    staff: f.rows.map(r => ({ id: r.id, name: r.name, group: r.group, days: r.days }))
  };
  save();
  cursor = { y: f.year, m: f.month };
  flow = null; tab = 'calendar';
  render();
  toast(old ? (changed.length ? `Roster updated: ${changed.length} day${changed.length > 1 ? 's' : ''} changed` : 'Roster updated: no changes to your days') : (silent ? 'Found your row' : 'Calendar ready. Works offline.'));
}

// ---------- calendar ----------
function latestMonth() {
  const keys = Object.keys(S.rosters).sort();
  const t = todayParts();
  if (S.rosters[mKey(t.y, t.m)]) return { y: t.y, m: t.m };
  const k = keys[keys.length - 1]; const [y, m] = k.split('-').map(Number);
  return { y, m: m - 1 };
}

function todayCard() {
  const t = todayParts();
  const type = typeOf(t.y, t.m, t.d);
  if (!type) return '';
  const h = S.hours;
  const sub = {
    day: `${h.dayStart} to ${h.dayEnd}. Free after about ${fmtMin(toMin(h.dayEnd) + 60)}.`,
    night: `Starts ${h.nightStart}. Free until about ${fmtMin(toMin(h.nightStart) - 60)}.`,
    off: 'Free all day.', training: 'Training day.', leave: 'Enjoy your time off.', other: 'Check the roster for this one.'
  }[type];
  const title = { day: 'Day shift today', night: `Night shift at ${h.nightStart}`, off: 'Off today', training: 'Training today', leave: 'On leave today', other: 'Other duty today' }[type];
  const tm = shiftDate(t.y, t.m, t.d, 1), tt = typeOf(tm.y, tm.m, tm.d);
  return `<div class="today bg-${type}" role="button" tabindex="0" data-act="open-day" data-date="${dKey(t.y, t.m, t.d)}"><span class="big">${ic(type)}</span><span><small>Today, ${shortLabel(t.y, t.m, t.d)}</small><b>${title}</b><small>${sub}${tt ? ` Tomorrow: ${TYPES[tt].label.toLowerCase()}.` : ''}</small></span></div>`;
}

function renderCalendar() {
  if (!cursor) cursor = latestMonth();
  const { y, m } = cursor;
  const r = S.rosters[mKey(y, m)];
  const t = todayParts();
  const n = daysIn(y, m);
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  let cells = WD.map(w => `<div class="wd">${w.slice(0, 1)}</div>`).join('') + '<div class="pad"></div>'.repeat(lead);
  const counts = {};
  for (let d = 1; d <= n; d++) {
    const type = typeOf(y, m, d);
    if (type) counts[type] = (counts[type] || 0) + 1;
    const ev = (S.events[dKey(y, m, d)] || []).length;
    const isT = y === t.y && m === t.m && d === t.d;
    const chg = r && r.changed && r.changed.includes(d);
    cells += `<button type="button" class="cell ${type ? 't-' + type : 'none'}${isT ? ' is-today' : ''}" data-act="open-day" data-date="${dKey(y, m, d)}" aria-label="${dateLabel(y, m, d)}, ${type ? TYPES[type].label : 'no roster'}${ev ? `, ${ev} event${ev > 1 ? 's' : ''}` : ''}${chg ? ', changed' : ''}">${chg ? '<span class="chg">•</span>' : ''}${ev ? '<span class="dot"></span>' : ''}${d}${type ? ic(type) : ''}</button>`;
  }
  // next free days from today (or from the 1st when viewing another month)
  const free = [];
  let s = (y === t.y && m === t.m) ? { y, m, d: t.d } : { y, m, d: 1 };
  for (let i = 0; i < 62 && free.length < 4; i++) { const p = shiftDate(s.y, s.m, s.d, i); if (typeOf(p.y, p.m, p.d) === 'off') free.push(p); }
  // upcoming events
  const upcoming = [];
  for (let i = 0; i < 31 && upcoming.length < 4; i++) { const p = shiftDate(t.y, t.m, t.d, i); for (const e of (S.events[dKey(p.y, p.m, p.d)] || [])) upcoming.push({ p, e }); }
  const changedN = r && r.changed ? r.changed.length : 0;
  return `<div class="status"><i></i>${r ? `Offline ready · roster synced ${fmtStamp(r.syncedAt)}` : 'Offline ready'}</div>
    ${y === t.y && m === t.m ? todayCard() : ''}
    ${changedN ? `<div class="banner">${ic('warn')}<span>${changedN} day${changedN > 1 ? 's' : ''} changed in the latest roster, marked with a red dot on the left: ${r.changed.map(d => d).join(', ')}.</span></div>` : ''}
    <div class="card">
      <div class="monthbar"><button type="button" class="iconbtn" data-act="month" data-dir="-1" aria-label="Previous month">${ic('left')}</button><h2 style="margin:0">${MONTHS[m]} ${y}</h2><button type="button" class="iconbtn" data-act="month" data-dir="1" aria-label="Next month">${ic('right')}</button></div>
      <div class="grid">${cells}</div>
      ${r ? '' : `<p class="mute small" style="margin:12px 0 0">No roster for ${MONTHS[m]} yet. <a href="#" data-act="go-roster">Upload it</a> and the days fill in. You can still add events.</p>`}
    </div>
    <div class="legend">${PICKABLE.map(k => pill(k, TYPES[k].short)).join('')}</div>
    ${free.length ? `<div class="card list"><h2>Next free days</h2>${free.map(p => `<div class="li"><span>${shortLabel(p.y, p.m, p.d)}</span>${pill('off', 'Free')}</div>`).join('')}</div>` : ''}
    ${upcoming.length ? `<div class="card list"><h2>Coming up</h2>${upcoming.map(({ p, e }) => `<div class="li" role="button" tabindex="0" data-act="open-day" data-date="${dKey(p.y, p.m, p.d)}"><span><b>${esc(e.title)}</b><br><span class="mute small">${shortLabel(p.y, p.m, p.d)}${e.time ? ', ' + esc(e.time) : ''}</span></span>${(() => { const ty = typeOf(p.y, p.m, p.d); return ty ? pill(ty, TYPES[ty].short) : ''; })()}</div>`).join('')}</div>` : ''}
    ${r ? `<div class="card"><h2>${MONTHS[m]} at a glance</h2><div class="totals">${['day', 'night', 'off', 'training', 'leave', 'other'].filter(k => counts[k]).map(k => `<span class="pill t-${k}"><span>${ic(k)} ${TYPES[k].short}</span><span>${counts[k]}</span></span>`).join('')}</div></div>` : ''}`;
}

// ---------- day sheet & events ----------
let openDate = null, editing = null;
function clash(y, m, d, time) {
  const type = typeOf(y, m, d), h = S.hours;
  const p = shiftDate(y, m, d, -1), prev = typeOf(p.y, p.m, p.d);
  if (!time) return type === 'day' || type === 'night' ? `You're on ${TYPES[type].label.toLowerCase()} this day` : type === 'training' ? 'Training day' : '';
  const t = toMin(time);
  if (prev === 'night' && t < toMin(h.nightEnd)) return `Still on last night's shift until ${h.nightEnd}`;
  if (type === 'day' && t >= toMin(h.dayStart) && t < toMin(h.dayEnd)) return `During your day shift (${h.dayStart} to ${h.dayEnd})`;
  if (type === 'night' && t >= toMin(h.nightStart)) return `During your night shift (from ${h.nightStart})`;
  if (type === 'night' && t >= toMin(h.nightStart) - 60) return `Close to your night shift at ${h.nightStart}`;
  if (type === 'training') return 'Training day, check the training hours';
  return '';
}
function openDay(key) { openDate = key; editing = null; renderSheet(); $('#sheet-wrap').hidden = false; setTimeout(() => $('#sheet [data-close-btn]')?.focus(), 30); }
function closeSheet() { $('#sheet-wrap').hidden = true; openDate = null; editing = null; render(); }
function renderSheet() {
  if (!openDate) return;
  const [y, mm, d] = openDate.split('-').map(Number), m = mm - 1;
  const type = typeOf(y, m, d);
  const b = shiftDate(y, m, d, -1), a = shiftDate(y, m, d, 1);
  const tb = typeOf(b.y, b.m, b.d), ta = typeOf(a.y, a.m, a.d);
  const evs = (S.events[openDate] || []).slice().sort((p, q) => (p.time || '99').localeCompare(q.time || '99'));
  const ed = editing ? (evs.find(e => e.id === editing) || { id: 'new', title: '', time: '', notes: '' }) : null;
  const r = S.rosters[mKey(y, m)];
  const changed = r && r.changed && r.changed.includes(d);
  $('#sheet').innerHTML = `<div class="head"><div><span class="mute">${dateLabel(y, m, d)}</span>
      <div class="title">${type ? { day: 'Day shift', night: 'Night shift', off: 'Off, free all day', training: 'Training', leave: 'On leave', other: 'Other duty' }[type] : 'No roster for this day'}</div>
      ${type ? pill(type) : ''}${changed ? ' <span class="pill t-other">Changed in latest roster</span>' : ''}</div>
      <button type="button" class="iconbtn" data-close data-close-btn aria-label="Close">${ic('x')}</button></div>
    <div class="list" style="margin-top:12px">
      <div class="li"><span class="mute">Day before, ${shortLabel(b.y, b.m, b.d)}</span>${tb ? pill(tb, TYPES[tb].short) : '<span class="mute small">No roster</span>'}</div>
      <div class="li"><span class="mute">Day after, ${shortLabel(a.y, a.m, a.d)}</span>${ta ? pill(ta, TYPES[ta].short) : '<span class="mute small">No roster</span>'}</div>
    </div>
    <h2 style="margin-top:16px">Events</h2>
    ${evs.length ? evs.map(e => { const w = clash(y, m, d, e.time); return `<div class="ev"><span class="t">${e.time ? esc(e.time) : 'Any time'}</span><span><b>${esc(e.title)}</b>${e.notes ? `<br><span class="mute small n">${esc(e.notes)}</span>` : ''}${w ? `<span class="warn">${ic('warn')}${esc(w)}</span>` : ''}</span><button type="button" class="btn ghost" style="min-height:40px;padding:0 12px" data-act="edit-ev" data-id="${e.id}">Edit</button></div>`; }).join('') : '<p class="mute small">Nothing planned.</p>'}
    ${ed ? `<form id="evform" class="card" style="margin:12px 0 0;box-shadow:none;border:1.5px solid var(--rule)">
      <label for="ev-title" style="margin-top:0">What</label><input type="text" id="ev-title" required maxlength="120" placeholder="e.g. Dentist" value="${esc(ed.title)}">
      <label for="ev-time">Time (optional)</label><input type="time" id="ev-time" value="${esc(ed.time)}">
      <p id="ev-warn" class="warn" style="min-height:1em"></p>
      <label for="ev-notes">Notes (optional)</label><textarea id="ev-notes" maxlength="500" placeholder="Place, what to bring…">${esc(ed.notes)}</textarea>
      <div class="two" style="margin-top:12px"><button type="submit" class="btn">${ed.id === 'new' ? 'Add event' : 'Save'}</button>${ed.id === 'new' ? '<button type="button" class="btn ghost" data-act="cancel-ev">Cancel</button>' : `<button type="button" class="btn danger" data-act="del-ev" data-id="${ed.id}">Delete</button>`}</div>
    </form>` : `<button type="button" class="btn full" style="margin-top:12px" data-act="add-ev">+ Add event</button>`}`;
  const ti = $('#ev-time');
  if (ti) { const upd = () => { $('#ev-warn').innerHTML = (w => w ? ic('warn') + esc(w) : '')(clash(y, m, d, ti.value)); }; ti.addEventListener('input', upd); upd(); }
}
document.addEventListener('submit', e => {
  if (e.target.id !== 'evform') return;
  e.preventDefault();
  const title = $('#ev-title').value.trim();
  if (!title) { $('#ev-title').focus(); return; }
  const list = S.events[openDate] = S.events[openDate] || [];
  const item = { title, time: $('#ev-time').value, notes: $('#ev-notes').value.trim() };
  if (editing === 'new') list.push(Object.assign({ id: uid() }, item));
  else Object.assign(list.find(x => x.id === editing) || {}, item);
  save(); editing = null; renderSheet(); toast('Event saved');
});

// ---------- roster tab ----------
function renderRoster() {
  const keys = Object.keys(S.rosters).sort().reverse();
  return `<h1>Roster</h1><p class="mute">Upload a new roster whenever it changes. The newest one replaces the old one for that month, and changed days are marked.</p>
    ${S.person ? `<div class="card"><div class="row"><span><span class="mute small">Your row</span><br><b>${esc(S.person.name)}</b></span><span class="mute small">${esc(S.person.group)}</span></div></div>` : ''}
    ${uploadCard(S.person ? 'Your row is found automatically next time, as long as your name and staff number stay the same.' : '')}
    <div class="card list"><h2>Saved months</h2>${keys.map(k => { const r = S.rosters[k]; return `<div class="li"><span><b>${MONTHS[r.month]} ${r.year}</b><br><span class="mute small">${esc(r.file)} · synced ${fmtStamp(r.syncedAt)}</span></span><span style="display:flex;gap:6px"><button type="button" class="btn ghost" style="min-height:40px;padding:0 12px" data-act="repick" data-key="${k}">Not me</button><button type="button" class="iconbtn" data-act="del-month" data-key="${k}" aria-label="Delete ${MONTHS[r.month]} ${r.year}">${ic('x')}</button></span></div>`; }).join('')}</div>`;
}

// ---------- settings ----------
function renderSettings() {
  const h = S.hours;
  const seen = new Set(Object.keys(S.codes));
  for (const r of Object.values(S.rosters)) for (const c of Object.values(r.days)) if (c) seen.add(c);
  return `<h1>Settings</h1>
  <div class="card"><h2>Shift hours</h2><p class="mute small">Used for the Today card and clash warnings on your events.</p>
    <div class="two"><div><label for="h-dayStart">${ic('day')} Day starts</label><input type="time" id="h-dayStart" data-hour="dayStart" value="${h.dayStart}"></div><div><label for="h-dayEnd">Day ends</label><input type="time" id="h-dayEnd" data-hour="dayEnd" value="${h.dayEnd}"></div>
    <div><label for="h-nightStart">${ic('night')} Night starts</label><input type="time" id="h-nightStart" data-hour="nightStart" value="${h.nightStart}"></div><div><label for="h-nightEnd">Night ends (next day)</label><input type="time" id="h-nightEnd" data-hour="nightEnd" value="${h.nightEnd}"></div></div></div>
  <div class="card list codes"><h2>What roster codes mean</h2><p class="mute small">You never see codes on the calendar. Change one here if the roster uses it differently.</p>
    ${[...seen].sort().map(c => `<div class="li"><b>${esc(c)}</b><select data-code="${esc(c)}" aria-label="Meaning of ${esc(c)}">${['day', 'night', 'off', 'training', 'leave', 'other'].map(t => `<option value="${t}"${(S.codes[c] || 'other') === t ? ' selected' : ''}>${TYPES[t].label}</option>`).join('')}</select></div>`).join('')}</div>
  <div class="card"><h2>Backup</h2><p class="mute small">Copy a backup of your rosters and events, and paste it back on a new phone.</p>
    <div class="two"><button type="button" class="btn ghost" data-act="backup">Copy backup</button><button type="button" class="btn ghost" data-act="restore">Restore</button></div></div>
  <div class="card"><h2>Start over</h2><p class="mute small">Removes all rosters, events and settings from this phone.</p><button type="button" class="btn danger full" data-act="reset">Delete everything</button></div>
  <p class="mute small" style="text-align:center">Shift Mate · works offline · data stays on this phone</p>`;
}
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.hour) { S.hours[t.dataset.hour] = t.value || S.hours[t.dataset.hour]; save(); toast('Saved'); }
  else if (t.matches('select[data-code]')) { S.codes[t.dataset.code] = t.value; save(); toast('Saved'); }
  else if (t.id === 'month' && flow) { flow.month = +t.value; render(); }
  else if (t.id === 'year' && flow) { flow.year = +t.value || flow.year; render(); }
  else if (t.id === 'file' && t.files[0]) { onFile(t.files[0]); t.value = ''; }
  else if (t.id === 'name') { S.name = t.value.trim(); save(); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'filter' && flow) { flow.filter = e.target.value; const pos = e.target.selectionStart; render(); const f = $('#filter'); f.focus(); f.setSelectionRange(pos, pos); }
});

function confirmSheet(html, onYes) {
  openDate = null;
  $('#sheet').innerHTML = html;
  $('#sheet-wrap').hidden = false;
  $('#sheet').querySelector('[data-yes]')?.addEventListener('click', () => { onYes(); });
}

// ---------- clicks ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act],[data-close]');
  if (!el) return;
  if (el.hasAttribute('data-close')) { closeSheet(); return; }
  const a = el.dataset.act;
  if (a === 'pick-file') { const n = $('#name'); if (n) S.name = n.value.trim(); if (!S.name) { $('#upload-msg').innerHTML = '<p class="err">Type your name first, then choose the PDF.</p>'; n?.focus(); return; } save(); $('#file').click(); }
  else if (a === 'cancel-flow') { flow = null; render(); }
  else if (a === 'show-all') { flow.showAll = true; render(); }
  else if (a === 'choose') { const row = flow.rows.find(r => r.id === el.dataset.id && r.name === el.dataset.name); if (row) choose(row); }
  else if (a === 'code-choice') { const code = el.parentElement.dataset.code; flow.answers[code] = el.dataset.type; render(); }
  else if (a === 'codes-done') { Object.assign(S.codes, flow.answers); commit(); }
  else if (a === 'month') { const d = +el.dataset.dir; const t = new Date(cursor.y, cursor.m + d, 1); cursor = { y: t.getFullYear(), m: t.getMonth() }; render(); }
  else if (a === 'open-day') { openDay(el.dataset.date); }
  else if (a === 'go-roster') { e.preventDefault(); go('roster'); }
  else if (a === 'add-ev') { editing = 'new'; renderSheet(); $('#ev-title')?.focus(); }
  else if (a === 'edit-ev') { editing = el.dataset.id; renderSheet(); $('#ev-title')?.focus(); }
  else if (a === 'cancel-ev') { editing = null; renderSheet(); }
  else if (a === 'del-ev') { S.events[openDate] = (S.events[openDate] || []).filter(x => x.id !== el.dataset.id); if (!S.events[openDate].length) delete S.events[openDate]; save(); editing = null; renderSheet(); toast('Event deleted'); }
  else if (a === 'repick') { const r = S.rosters[el.dataset.key]; flow = { step: 'pick', file: r.file, rows: r.staff || [], month: r.month, year: r.year, monthFound: true, showAll: true, filter: '' }; render(); }
  else if (a === 'del-month') {
    const k = el.dataset.key, r = S.rosters[k];
    confirmSheet(`<div class="title">Delete ${MONTHS[r.month]} ${r.year}?</div><p class="mute">The roster for this month is removed. Your events stay.</p><div class="two"><button type="button" class="btn danger" data-yes>Delete</button><button type="button" class="btn ghost" data-close>Keep</button></div>`,
      () => { delete S.rosters[k]; save(); cursor = null; closeSheet(); toast('Month deleted'); });
  }
  else if (a === 'backup') {
    const txt = JSON.stringify(S);
    try { await navigator.clipboard.writeText(txt); toast('Backup copied. Paste it somewhere safe.'); }
    catch (err) { confirmSheet(`<div class="title">Your backup</div><p class="mute small">Copy all of this text and keep it somewhere safe.</p><textarea readonly style="min-height:160px">${esc(txt)}</textarea><button type="button" class="btn full" style="margin-top:10px" data-close>Done</button>`, () => {}); }
  }
  else if (a === 'restore') {
    confirmSheet(`<div class="title">Restore a backup</div><p class="mute small">Paste the backup text. It replaces what's on this phone.</p><textarea id="restore-txt" style="min-height:160px"></textarea><p id="restore-err" class="err"></p><div class="two"><button type="button" class="btn" data-yes>Restore</button><button type="button" class="btn ghost" data-close>Cancel</button></div>`,
      () => { try { const d = JSON.parse($('#restore-txt').value); if (!d || !d.rosters) throw 0; S = Object.assign(fresh(), d); save(); cursor = null; closeSheet(); toast('Backup restored'); } catch (err) { $('#restore-err').textContent = "That doesn't look like a Shift Mate backup."; } });
  }
  else if (a === 'reset') {
    confirmSheet(`<div class="title">Delete everything?</div><p class="mute">All rosters, events and settings on this phone are removed. This can't be undone.</p><div class="two"><button type="button" class="btn danger" data-yes>Delete everything</button><button type="button" class="btn ghost" data-close>Cancel</button></div>`,
      () => { S = fresh(); save(); cursor = null; tab = 'calendar'; closeSheet(); });
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#sheet-wrap').hidden) closeSheet();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-act]')) { e.preventDefault(); e.target.click(); }
});

render();

// ---------- offline ----------
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
}
