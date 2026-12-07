// Training: Cardio (logged here, or from WHOOP when it's turned on) and Progress (fitness markers,
// totals, records, charts).
import { h, icon, fmt0, fmt1, todayISO, relDay, shortDate, toast, confirmSheet } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, imperial, wUnit, toDisplayW, liftDisplay, whoopOn, appleOn } from '../store.js';
import { pageHead, loading, foldCard } from '../components.js';
import { chart, dateTicks } from '../charts.js';
import { fmtHold } from '../hold.js';
import { loadDaytime } from '../daytime.js';

export const ACTIVITY_GROUPS = [
  ['Run, walk, ride', ['Run', 'Walk', 'Bike', 'Hike']],
  ['Machines', ['Row', 'Ski erg', 'Air bike', 'Elliptical', 'Stairs']],
  ['Water', ['Swim', 'Open water swim']],
  ['Skill and sport', ['Boxing', 'Kickboxing', 'Jump rope', 'Climbing', 'Team sport', 'Racket sport']],
  ['Classes', ['Yoga', 'Pilates', 'HIIT class', 'Other']],
];
export const ACTIVITIES = ACTIVITY_GROUPS.flatMap(([, a]) => a);
/** Done in rounds: style, rounds, round and rest, and a round timer. */
const ROUND_ACTS = new Set(['Boxing', 'Kickboxing']);
const ROUND_STYLES = ['Heavy bag', 'Pads', 'Shadow', 'Sparring', 'Class'];
const ICON = { Run: 'run', Walk: 'walk', Bike: 'bike', 'Jump rope': 'rope', Row: 'row', Swim: 'swim', Hike: 'hike', Stairs: 'stairs' };
const DISTANCE = new Set(['Run', 'Walk', 'Bike', 'Row', 'Swim', 'Hike', 'Ski erg', 'Open water swim']);
const SPEED = new Set(['Bike']);
// Where a session was done, for activities where it changes what you log and how pace compares.
export const SETTINGS = { Run: ['treadmill', 'track', 'road'], Walk: ['treadmill', 'track', 'road'], Bike: ['stationary', 'road'] };
export const SETTING_NAME = { treadmill: 'Treadmill', track: 'Track', road: 'Road', stationary: 'Stationary' };
const LAPS = [[200, '200 m'], [400, '400 m'], [402.336, '1/4 mi']];
const MI = 1609.344, FT = 0.3048;
const ZONE_COLORS = ['var(--rule)', 'var(--soft-primary)', 'var(--sleep-light)', 'var(--primary)', 'var(--yellow)', 'var(--red)'];

/* ---------- formatting ---------- */
export const distUnit = () => (imperial() ? 'mi' : 'km');
export const toDist = (m) => (m == null ? null : imperial() ? m / MI : m / 1000);
export const fromDist = (v) => (v == null || v === '' || Number.isNaN(+v) ? null : imperial() ? +v * MI : +v * 1000);
export function fmtDist(m) {
  if (m == null) return '-';
  const d = toDist(m);
  let t = d >= 100 ? String(Math.round(d)) : d.toFixed(d >= 10 ? 1 : 2);
  if (t.includes('.')) t = t.replace(/\.?0+$/, '');
  return `${t} ${distUnit()}`;
}
export function fmtDur(s) {
  if (s == null) return '-';
  s = Math.round(s);
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}
export function fmtHours(s) {
  if (!s) return '0 min';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
/** Pace (min per mi/km) or speed (mph/kmh) as text. */
export function fmtPace(activity, distM, durS) {
  if (!distM || !durS) return null;
  const d = toDist(distM);
  if (SPEED.has(activity)) return `${fmt1(d / (durS / 3600))} ${imperial() ? 'mph' : 'km/h'}`;
  const secPer = Math.round(durS / d);
  return `${Math.floor(secPer / 60)}:${String(secPer % 60).padStart(2, '0')}/${distUnit()}`;
}
const actIcon = (a) => icon(ICON[a] || 'pulse');

export function trainSwitch(current) {
  return h('nav', { class: 'segmented big five', 'aria-label': 'Training sections' },
    h('a', { href: '#/train', 'aria-current': current === 'overview' ? 'page' : null }, 'Overview'),
    h('a', { href: '#/train/strength', 'aria-current': current === 'strength' ? 'page' : null }, 'Strength'),
    h('a', { href: '#/train/cardio', 'aria-current': current === 'cardio' ? 'page' : null }, 'Cardio'),
    h('a', { href: '#/train/stretch', 'aria-current': current === 'stretch' ? 'page' : null }, 'Stretch'),
    h('a', { href: '#/train/progress', 'aria-current': current === 'progress' ? 'page' : null }, 'Progress'));
}

function sessionTitle(s) {
  const where = s.setting && s.setting !== 'road' ? `, ${SETTING_NAME[s.setting].toLowerCase()}` : '';
  if (s.distance_m && DISTANCE.has(s.activity)) return `${s.activity}${where}, ${fmtDist(s.distance_m)}`;
  if (where && s.duration_s) return `${s.activity}${where}, ${fmtHours(s.duration_s)}`;
  if (s.reps) return `${s.activity}, ${fmt0(s.reps)} skips`;
  if (s.duration_s) return `${s.activity}, ${fmtHours(s.duration_s)}`;
  return s.activity;
}
function sessionMeta(s) {
  return [relDay(s.date), s.duration_s && (s.distance_m || s.reps) ? fmtDur(s.duration_s) : null, fmtPace(s.activity, s.distance_m, s.duration_s),
    s.avg_hr ? `avg HR ${s.avg_hr}` : null, s.strain != null ? `strain ${fmt1(s.strain)}` : null].filter(Boolean).join(', ');
}
function zonesBar(z) {
  const total = z?.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const label = z.map((v, i) => (v ? `zone ${i} ${Math.round(v / 60)} min` : null)).filter(Boolean).join(', ');
  return h('div', { class: 'zones', role: 'img', 'aria-label': `Heart rate zones: ${label}` }, z.map((v, i) => (v ? h('div', { style: { flex: v, background: ZONE_COLORS[i] } }) : null)));
}

/* ---------- cardio list ---------- */

const addDaysISO = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

export async function renderCardio(root) {
  await loadSummary();
  const from = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
  const { sessions } = await get('cardio', { from });
  const today = todayISO();
  const weekStart = (iso) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const thisWeek = weekStart(today);
  const wk = sessions.filter(s => s.date >= thisWeek);
  const weeks = [];
  for (let k = 7; k >= 0; k--) { const d = new Date(thisWeek + 'T12:00:00'); d.setDate(d.getDate() - k * 7); weeks.push(d.toISOString().slice(0, 10)); }
  const byWeek = weeks.map(w => sessions.filter(s => weekStart(s.date) === w).reduce((a, s) => a + (s.distance_m || 0), 0));
  const recent = sessions.filter(s => s.date >= addDaysISO(today, -89));
  const recentDist = recent.reduce((a, s) => a + (s.distance_m || 0), 0);
  const recentSummary = `${recent.length} session${recent.length === 1 ? '' : 's'}${recentDist ? `, ${fmt0(toDist(recentDist))} ${distUnit()}` : ''}`;
  const missing = sessions.filter(s => s.whoop_id && !s.distance_m && DISTANCE.has(s.activity) && s.date >= weeks[6]);

  const row = (s) => h('a', { class: 'cardio-row', href: s.id ? `#/train/cardio/${s.id}` : `#/train/cardio/whoop/${encodeURIComponent(s.whoop_id)}` },
    h('span', { class: 'act-ic', 'aria-hidden': 'true' }, actIcon(s.activity)),
    h('span', { class: 'main' },
      h('span', { class: 'title' }, sessionTitle(s)),
      h('span', { class: 'small muted' }, sessionMeta(s)),
      zonesBar(s.zones)),
    h('span', { class: 'badge' + (s.whoop_id ? ' dark' : '') }, s.whoop_id ? 'WHOOP' : 'Logged'));

  root.replaceChildren(
    pageHead('Training', 'Cardio', [h('a', { class: 'btn sm primary', href: '#/train/cardio/new' }, icon('plus', 18), 'Log cardio')]),
    h('div', { class: 'stack' },
      trainSwitch('cardio'),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-2', 'aria-label': 'This week' },
          h('div', { class: 'grid-3' },
            h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '34px', color: 'var(--kcal)' } }, toDist(wk.reduce((a, s) => a + (s.distance_m || 0), 0)).toFixed(1)), h('span', { class: 'label' }, `${distUnit()} this week`)),
            h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '34px' } }, fmtDur(wk.reduce((a, s) => a + (s.duration_s || 0), 0)).replace(/:\d\d$/, '')), h('span', { class: 'label' }, 'hours')),
            h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '34px' } }, wk.length), h('span', { class: 'label' }, wk.length === 1 ? 'session' : 'sessions'))),
          h('span', { class: 'small muted', style: { fontWeight: 500 } }, `${distUnit() === 'mi' ? 'Miles' : 'Kilometers'} per week, last 8 weeks`),
          chart({ n: 8, w: 520, h: 150, yMin: 0, bars: [{ values: byWeek.map(toDist), colorFn: (v, i) => (i === 7 ? 'var(--kcal)' : 'var(--soft-primary)') }],
            xLabels: dateTicks(weeks, 3), yFormat: (v) => fmt0(v), label: `Distance per week for 8 weeks: ${byWeek.map(m => toDist(m).toFixed(1)).join(', ')} ${distUnit()}` })),
        h('div', { class: 'grow-3 stack' },
          missing.length ? h('a', { class: 'callout', href: missing[0].id ? `#/train/cardio/${missing[0].id}` : `#/train/cardio/whoop/${encodeURIComponent(missing[0].whoop_id)}` },
            h('span', { class: 'main' },
              h('span', { class: 'title' }, missing.length === 1
                ? `${relDay(missing[0].date)}'s WHOOP ${missing[0].activity.toLowerCase()} has no distance`
                : `${missing.length} WHOOP workouts from the last two weeks have no distance`),
              h('span', { class: 'small muted' }, 'Add it so it counts toward totals and records. Indoor sessions can stay as they are.')),
            h('span', { class: 'title' }, 'Add')) : null,
          foldCard({ key: 'cardio-history', title: 'Last 90 days', label: 'Recent cardio', summary: recentSummary },
            recent.length ? h('div', { class: 'list' }, recent.map(row))
              : h('p', { class: 'note' }, appleOn() ? 'Log a run, walk, ride, row, swim or class here. With the Apple Health Shortcut set up, heart rate fills in for the time you log.' : whoopOn() ? 'Log a run, walk, ride, row, swim or class here. WHOOP workouts show up here on their own; link one to a session to add its heart rate and strain.' : 'Log a run, walk, ride, row, swim or class here.'))))));
}

/* ---------- cardio form ---------- */

function parseDur(txt) {
  const p = String(txt || '').trim().split(':').map(x => parseFloat(x));
  if (!p.length || p.some(Number.isNaN)) return null;
  const s = p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : p[0] * 60;
  return s > 0 ? Math.round(s) : null;
}

export async function renderCardioForm(root, { id = null, whoopId = null } = {}) {
  root.replaceChildren(loading());
  await loadSummary();
  let s = { date: todayISO(), activity: 'Run', start_time: '', duration_s: null, distance_m: null, avg_hr: null, max_hr: null, elevation_m: null, effort: null, kcal: null, reps: null, notes: '', whoop_id: null };
  let whoop = null;
  const from = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  if (id) s = { ...s, ...(await get('cardio/get', { id })).session };
  // From a scheduled session: its activity, where and day come in with the link.
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  if (!id && !whoopId) {
    if (ACTIVITIES.includes(q.get('activity'))) s.activity = q.get('activity');
    if (q.get('setting')) s.setting = q.get('setting');
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('date') || '') && q.get('date') <= todayISO()) s.date = q.get('date');
  }
  const near = (await get('cardio', { from })).sessions;
  if (whoopId) {
    whoop = near.find(x => x.whoop_id === whoopId);
    if (!whoop) { const all = (await get('cardio', { from: '2000-01-01' })).sessions; whoop = all.find(x => x.whoop_id === whoopId); }
    if (whoop?.id) { location.hash = `#/train/cardio/${whoop.id}`; return; }
    if (whoop) s = { ...s, ...whoop, id: null };
  } else if (s.whoop_id) whoop = s;

  let activity = ACTIVITIES.includes(s.activity) ? s.activity : 'Other';
  // Where: the last place you did this activity, for a new session; road for older sessions.
  const lastWhere = (a) => { try { return JSON.parse(localStorage.getItem('ff_cardio_where') || '{}')[a]; } catch { return null; } };
  const pickWhere = (a, cur) => (SETTINGS[a] ? (SETTINGS[a].includes(cur) ? cur : SETTINGS[a].includes(lastWhere(a)) ? lastWhere(a) : 'road') : null);
  let where = pickWhere(activity, s.id || s.whoop_id ? (s.setting || 'road') : s.setting);
  const actBox = h('div', { class: 'stack', style: { gap: '10px' }, role: 'radiogroup', 'aria-label': 'Activity' });
  const drawActs = () => actBox.replaceChildren(...ACTIVITY_GROUPS.map(([g, list]) => h('div', { class: 'act-group' },
    h('span', { class: 'tiny muted act-group-name' }, g),
    h('div', { class: 'chips' }, list.map(a => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(a === activity), onclick: () => { activity = a; where = pickWhere(a, where); drawActs(); drawWhere(); syncFields(); } }, a))))));
  const whereBox = h('div', { class: 'segmented big', role: 'radiogroup', 'aria-label': 'Where' });
  const whereField = h('div', { class: 'field' }, h('span', null, 'Where'), whereBox);
  const drawWhere = () => {
    whereField.hidden = !SETTINGS[activity];
    whereBox.replaceChildren(...(SETTINGS[activity] || []).map(k => h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === where), onclick: () => { where = k; drawWhere(); syncFields(); } }, SETTING_NAME[k])));
  };
  drawActs();
  drawWhere();

  const inp = (id, value, attrs = {}) => h('input', { id, value: value ?? '', ...attrs });
  const fld = (label, el, cls) => h('label', { class: 'field' + (cls ? ' ' + cls : ''), for: el.id }, label, el);
  const dateIn = inp('cd-date', s.date, { type: 'date', max: todayISO() });
  const timeIn = inp('cd-time', s.start_time || '', { type: 'time' });
  const durIn = inp('cd-dur', s.duration_s ? fmtDur(s.duration_s) : '', { inputmode: 'numeric', placeholder: 'h:mm:ss or mm:ss' });
  const distIn = inp('cd-dist', s.distance_m ? +toDist(s.distance_m).toFixed(2) : '', { inputmode: 'decimal' });
  const repsIn = inp('cd-reps', s.reps ?? '', { inputmode: 'numeric' });
  const hrIn = inp('cd-hr', s.avg_hr ?? '', { inputmode: 'numeric' });
  const maxIn = inp('cd-max', s.max_hr ?? '', { inputmode: 'numeric' });
  const elevIn = inp('cd-elev', s.elevation_m != null ? Math.round(imperial() ? s.elevation_m / FT : s.elevation_m) : '', { inputmode: 'numeric', placeholder: 'Optional' });
  const effIn = inp('cd-eff', s.effort ?? '', { inputmode: 'numeric', placeholder: 'Optional' });
  const kcalIn = inp('cd-kcal', s.kcal != null ? Math.round(s.kcal) : '', { inputmode: 'numeric', placeholder: 'Optional' });
  const notesIn = h('textarea', { id: 'cd-notes', rows: 2, placeholder: 'Route, conditions, how it felt' }, s.notes || '');
  // Rounds: boxing and kickboxing.
  const det = s.detail || {};
  let style = det.style || 'Heavy bag';
  const roundsIn = inp('cd-rounds', det.rounds ?? 6, { inputmode: 'numeric' });
  const roundIn = inp('cd-round', fmtDur(det.round_s ?? 180), { inputmode: 'numeric', placeholder: '3:00' });
  const restIn = inp('cd-rest', fmtDur(det.rest_s ?? 60), { inputmode: 'numeric', placeholder: '1:00' });
  const styleBox = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Style' });
  const drawStyle = () => styleBox.replaceChildren(...ROUND_STYLES.map(x => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(style === x), onclick: () => { style = x; drawStyle(); } }, x)));
  drawStyle();
  const roundTotal = h('span', { class: 'small muted' });
  const roundsMath = () => {
    const n = parseInt(roundsIn.value, 10) || 0, r = parseDur(roundIn.value) || 0, rest = parseDur(restIn.value) || 0;
    const tot = n * r + Math.max(0, n - 1) * rest;
    roundTotal.textContent = n && r ? `${n} × ${fmtDur(r)} with ${fmtDur(rest)} rest = ${fmtDur(tot)}` : '';
    return { n, r, rest, tot };
  };
  [roundsIn, roundIn, restIn].forEach(el => el.addEventListener('input', () => { roundsMath(); }));
  const startRounds = async () => {
    const { n, r, rest } = roundsMath();
    if (!n || !r) { toast('Enter rounds and round length', 'error'); return; }
    const { openRoundTimer } = await import('./roundtimer.js');
    const { roundPhases } = await import('../rounds.js');
    const started = new Date();
    openRoundTimer({ title: activity, subtitle: `${style}, ${n} × ${fmtDur(r)}`, kind: 'rounds', phases: roundPhases({ rounds: n, work: r, rest }),
      onFinish: (res) => {
        roundsIn.value = res.rounds; roundsMath();
        durIn.value = fmtDur(res.total_s);
        if (!timeIn.value) timeIn.value = `${String(started.getHours()).padStart(2, '0')}:${String(started.getMinutes()).padStart(2, '0')}`;
        toast(`${res.rounds} round${res.rounds === 1 ? '' : 's'} logged. Add effort and save.`);
      } });
  };
  const roundsCard = h('section', { class: 'card', 'aria-label': 'Rounds' },
    h('h2', null, 'Rounds'),
    h('div', { class: 'field' }, h('span', null, 'Style'), styleBox),
    h('div', { class: 'grid-3' }, fld('Rounds', roundsIn), fld('Round', roundIn), fld('Rest', restIn)),
    roundTotal,
    h('button', { class: 'btn kcal block', type: 'button', onclick: startRounds }, icon('timer', 18), 'Start rounds timer'));
  roundsMath();
  // Treadmill: speed and incline. Track: laps and lap length. Stationary bike: resistance, cadence, power.
  const speedIn = inp('cd-speed', '', { inputmode: 'decimal', placeholder: 'Average' });
  const inclineIn = inp('cd-incline', s.incline_pct ?? '', { inputmode: 'decimal', placeholder: 'Average' });
  const lapsIn = inp('cd-laps', s.laps ?? '', { inputmode: 'numeric' });
  let lapM = s.lap_m || 400;
  const lapOther = inp('cd-lapm', LAPS.some(([m]) => Math.abs(m - lapM) < 0.01) ? '' : lapM, { inputmode: 'decimal', placeholder: 'Meters' });
  const lapBox = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Lap length' });
  const drawLap = () => {
    const known = LAPS.find(([m]) => Math.abs(m - lapM) < 0.01);
    lapBox.replaceChildren(...LAPS.map(([m, l]) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(known?.[0] === m), onclick: () => { lapM = m; lapOther.value = ''; drawLap(); syncFields(); } }, l)),
      h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(!known), onclick: () => { lapM = parseFloat(lapOther.value) || 0; drawLap(); lapOther.focus(); syncFields(); } }, 'Other'));
    lapOther.hidden = !!known;
  };
  lapOther.addEventListener('input', () => { lapM = parseFloat(lapOther.value.replace(',', '.')) || 0; syncFields(); });
  drawLap();
  let lapTimes = (s.lap_times || []).map(fmtDur);
  const lapTimesBox = h('div', { class: 'lap-times' });
  const drawLapTimes = () => {
    const n = Math.min(60, Math.max(0, parseInt(lapsIn.value, 10) || 0));
    const fastest = Math.min(...lapTimes.slice(0, n).map(parseDur).filter(Boolean));
    lapTimesBox.replaceChildren(...Array.from({ length: n }, (_, i) => h('label', { class: 'lap-time' }, `Lap ${i + 1}`,
      h('input', { value: lapTimes[i] || '', inputmode: 'numeric', placeholder: 'm:ss', 'aria-label': `Lap ${i + 1} time`, class: parseDur(lapTimes[i]) === fastest ? 'fastest' : '',
        onchange: (e) => { lapTimes[i] = e.target.value.trim(); drawLapTimes(); syncFields(); } }))));
  };
  const lapDetails = h('details', { class: 'lap-details', open: lapTimes.length > 0 }, h('summary', null, 'Lap times (optional)'), lapTimesBox,
    h('p', { class: 'tiny muted' }, 'The fastest lap is highlighted. Lap times add up to the time if you leave it blank.'));
  lapsIn.addEventListener('input', () => { drawLapTimes(); syncFields(); });
  drawLapTimes();
  const resIn = inp('cd-res', s.resistance ?? '', { inputmode: 'decimal', placeholder: 'Level' });
  const cadIn = inp('cd-cad', s.cadence ?? '', { inputmode: 'numeric', placeholder: 'rpm' });
  const wattsIn = inp('cd-watts', s.watts ?? '', { inputmode: 'numeric', placeholder: 'Average' });
  const speedUnit = () => (imperial() ? 'mph' : 'km/h');
  const pace = h('span', { class: 'num', style: { fontSize: '24px' } }, '-');
  const paceLabel = h('span', { class: 'small muted' });
  const distField = fld(`Distance (${distUnit()})`, distIn);
  const repsField = fld('Skips (optional)', repsIn);
  const elevField = fld(`Elevation gain (${imperial() ? 'ft' : 'm'})`, elevIn);
  const speedField = fld(`Speed (${speedUnit()})`, speedIn);
  const inclineField = fld('Incline (%)', inclineIn);
  const lapsField = fld('Laps', lapsIn);
  const lapLenField = h('div', { class: 'field' }, h('span', null, 'Lap length'), lapBox, lapOther);
  const bikeFields = h('div', { class: 'form-grid' }, fld('Resistance', resIn), fld('Cadence (rpm)', cadIn), fld('Average power (W)', wattsIn));
  const trackDist = h('span', { class: 'num', style: { fontSize: '24px' } }, '-');
  const paceBox = h('div', { class: 'pace-box' }, h('div', { class: 'pace-cell' }, paceLabel, pace), h('div', { class: 'pace-cell extra' }, trackDist));
  const num = (el) => { const v = parseFloat(String(el.value).replace(',', '.')); return Number.isNaN(v) ? null : v; };
  const lapSecs = () => lapTimes.slice(0, parseInt(lapsIn.value, 10) || 0).map(parseDur).filter(Boolean);
  // The distance in meters right now, from the box or, on a track, from laps.
  const distNow = () => (where === 'track' && num(lapsIn) && lapM ? num(lapsIn) * lapM : fromDist(num(distIn)));
  const durNow = () => parseDur(durIn.value) || (where === 'track' && lapSecs().length ? lapSecs().reduce((a, b) => a + b, 0) : null);
  const syncFields = () => {
    const distAct = DISTANCE.has(activity) || activity === 'Other' || activity === 'Elliptical' || activity === 'Stairs';
    distField.hidden = !distAct || where === 'track';
    repsField.hidden = activity !== 'Jump rope';
    speedField.hidden = inclineField.hidden = where !== 'treadmill';
    lapsField.hidden = lapLenField.hidden = lapDetails.hidden = where !== 'track';
    bikeFields.hidden = where !== 'stationary';
    // Treadmill elevation follows from incline and distance unless you typed it.
    if (where === 'treadmill' && num(inclineIn) > 0 && distNow()) {
      const m = distNow() * num(inclineIn) / 100;
      elevIn.placeholder = `${fmt0(imperial() ? m / FT : m)} from incline`;
    } else elevIn.placeholder = 'Optional';
    const d = distNow(), t = durNow();
    const p = fmtPace(activity, d, t);
    paceLabel.textContent = SPEED.has(activity) ? 'Average speed' : 'Average pace';
    pace.textContent = p || '-';
    const extra = paceBox.querySelector('.extra');
    if (where === 'track') {
      extra.hidden = false;
      const laps = lapSecs();
      trackDist.replaceChildren(d ? fmtDist(d) : '-', h('span', { class: 'small muted', style: { display: 'block', fontFamily: 'var(--body)', fontWeight: 500 } },
        laps.length ? `avg lap ${fmtDur(laps.reduce((a, b) => a + b, 0) / laps.length)}` : d ? `${fmt0(d)} m` : 'from laps'));
    } else if (where === 'treadmill' && !SPEED.has(activity) && d && t) {
      extra.hidden = false;
      trackDist.replaceChildren(`${fmt1(toDist(d) / (t / 3600))} ${speedUnit()}`, h('span', { class: 'small muted', style: { display: 'block', fontFamily: 'var(--body)', fontWeight: 500 } }, 'average speed'));
    } else extra.hidden = true;
    paceBox.hidden = !distAct;
    roundsCard.hidden = !ROUND_ACTS.has(activity);
  };
  // Treadmill: distance and speed fill each other in from the time.
  distIn.addEventListener('input', () => { const t = parseDur(durIn.value), d = num(distIn); if (where === 'treadmill' && t && d) speedIn.value = +(d / (t / 3600)).toFixed(1); syncFields(); });
  speedIn.addEventListener('input', () => { const t = parseDur(durIn.value), v = num(speedIn); if (t && v) distIn.value = +(v * t / 3600).toFixed(2); syncFields(); });
  durIn.addEventListener('input', () => { const t = parseDur(durIn.value), v = num(speedIn); if (where === 'treadmill' && t && v && !num(distIn)) distIn.value = +(v * t / 3600).toFixed(2); syncFields(); });
  [inclineIn].forEach(el => el.addEventListener('input', syncFields));
  if (s.distance_m && s.duration_s) speedIn.value = +(toDist(s.distance_m) / (s.duration_s / 3600)).toFixed(1);
  syncFields();

  // WHOOP workouts on the same day that aren't linked to anything yet.
  const linkBox = h('section', { class: 'card dark', 'aria-label': 'WHOOP workout' });
  let linkId = s.whoop_id || null;
  const drawLink = () => {
    const w = linkId ? (whoop?.whoop_id === linkId ? whoop : near.find(x => x.whoop_id === linkId)) : null;
    const options = near.filter(x => x.source === 'whoop' && x.date === dateIn.value);
    linkBox.replaceChildren(...[
      h('div', { class: 'card-head' }, h('h2', null, 'WHOOP workout'),
        linkId ? h('button', { class: 'btn sm', type: 'button', style: { background: 'transparent', color: '#fff', borderColor: 'rgba(255,255,255,0.3)' }, onclick: () => { linkId = null; drawLink(); } }, 'Unlink') : null),
      w ? h('p', { class: 'note' }, `${w.sport || w.activity}, ${w.start_time || ''}${w.duration_s ? `, ${fmtHours(w.duration_s)}` : ''}. Strain, heart rate zones and calories come from WHOOP; what you enter here fills the gaps.`)
        : options.length ? h('div', { class: 'stack' },
            h('p', { class: 'note' }, 'Link a WHOOP workout from this day to merge its strain, heart rate and calories with what you log.'),
            ...options.map(o => h('button', { class: 'btn sm', type: 'button', style: { justifyContent: 'flex-start' }, onclick: () => { linkId = o.whoop_id; whoop = o; drawLink(); } },
              `${o.sport || o.activity}, ${o.start_time || ''}${o.duration_s ? `, ${fmtHours(o.duration_s)}` : ''}`)))
          : h('p', { class: 'note' }, 'No unlinked WHOOP workouts on this day.'),
      w ? h('div', { class: 'grid-3' },
        h('div', { class: 'stat' }, h('span', { class: 'num' }, w.strain != null ? fmt1(w.strain) : '-'), h('span', { class: 'label' }, 'strain')),
        h('div', { class: 'stat' }, h('span', { class: 'num' }, w.max_hr ?? '-'), h('span', { class: 'label' }, 'max HR')),
        h('div', { class: 'stat' }, h('span', { class: 'num' }, w.kcal != null ? fmt0(w.kcal) : '-'), h('span', { class: 'label' }, 'kcal'))) : null,
      w ? zonesBar(w.zones) : null].filter(Boolean));
  };
  dateIn.addEventListener('change', drawLink);
  drawLink();

  // Stretching attached to this activity: the warm-up is offered here, the cool-down follows the save.
  const { attachedStretch } = await import('./train.js');
  const isNew = !s.id && !whoopId;
  const warm = isNew && !q.has('nowarm') ? await attachedStretch({ activity }, 'before') : null;
  const backHere = `#/train/cardio/new?${new URLSearchParams({ ...Object.fromEntries(q), activity, nowarm: '1' })}`;
  const warmCard = warm ? h('a', { class: 'linkcard', href: `#/train/stretch/run/${warm.id}?next=${encodeURIComponent(backHere)}` },
    h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, h('span', { style: { fontWeight: 600 } }, `Warm up first: ${warm.name}`),
      h('span', { class: 'small', style: { color: 'var(--on-deep-muted)' } }, `About ${Math.max(1, Math.round(warm.est_s / 60))} min, guided`)),
    h('span', { class: 'btn sm light' }, 'Start')) : null;
  const save = async () => {
    const dur = parseDur(durIn.value);
    if (durIn.value.trim() && !dur) { toast('Enter the time as h:mm:ss or mm:ss', 'error'); durIn.focus(); return; }
    const laps = where === 'track' ? lapSecs() : [];
    const body = {
      id: s.id || null, date: dateIn.value, start_time: timeIn.value || null, activity, setting: where,
      duration_s: dur || (laps.length ? Math.round(laps.reduce((a, b) => a + b, 0)) : null),
      distance_m: where === 'track' ? distNow() : distField.hidden ? null : fromDist(num(distIn)), reps: repsField.hidden ? null : num(repsIn),
      avg_hr: num(hrIn), max_hr: num(maxIn), elevation_m: num(elevIn) == null ? null : imperial() ? num(elevIn) * FT : num(elevIn),
      effort: num(effIn), kcal: num(kcalIn), notes: notesIn.value.trim() || null, whoop_id: linkId,
      incline_pct: where === 'treadmill' ? num(inclineIn) : null,
      laps: where === 'track' ? num(lapsIn) : null, lap_m: where === 'track' ? lapM || null : null, lap_times: laps,
      resistance: where === 'stationary' ? num(resIn) : null, cadence: where === 'stationary' ? num(cadIn) : null, watts: where === 'stationary' ? num(wattsIn) : null,
      detail: ROUND_ACTS.has(activity) ? { style, rounds: roundsMath().n || null, round_s: roundsMath().r || null, rest_s: roundsMath().rest || null } : null,
    };
    if (ROUND_ACTS.has(activity) && !body.duration_s && roundsMath().tot) body.duration_s = roundsMath().tot;
    if (where) { try { const m = JSON.parse(localStorage.getItem('ff_cardio_where') || '{}'); m[activity] = where; localStorage.setItem('ff_cardio_where', JSON.stringify(m)); } catch {} }
    if (!body.duration_s && !body.distance_m && !body.whoop_id) { toast('Enter a time or a distance', 'error'); return; }
    try {
      const r = await post('cardio/save', body);
      toast(r.queued ? 'Saved offline. It will sync when you reconnect.' : 'Session saved');
      const cool = isNew && !r.queued ? (q.get('cooldown') ? { id: +q.get('cooldown') } : await attachedStretch({ activity }, 'after')) : null;
      location.hash = cool ? `#/train/stretch/run/${cool.id}?next=${encodeURIComponent('#/train/cardio')}` : '#/train/cardio';
    } catch (e) { toast(e.message, 'error'); }
  };

  root.replaceChildren(
    pageHead(whoopId ? 'Add details to a WHOOP workout' : s.id ? shortDate(s.date) : 'Cardio', s.id ? 'Edit session' : 'Log cardio', [
      h('a', { class: 'btn sm ghost', href: '#/train/cardio' }, 'Cancel'),
      h('button', { class: 'btn sm primary', onclick: save }, 'Save')]),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      warmCard,
      h('section', { class: 'card', 'aria-label': 'Activity' }, h('h2', null, 'Activity'), actBox, whereField),
      roundsCard,
      h('section', { class: 'card', 'aria-label': 'Details' },
        h('div', { class: 'grid-2' }, fld('Date', dateIn), fld('Start time', timeIn)),
        h('div', { class: 'grid-2' }, lapsField, fld('Time', durIn), distField, speedField, inclineField),
        lapLenField, lapDetails,
        paceBox, repsField, bikeFields,
        h('div', { class: 'form-grid' }, fld('Avg HR', hrIn), fld('Max HR', maxIn), elevField, fld('Effort, 1 to 10', effIn), fld('Calories', kcalIn)),
        fld('Notes', notesIn)),
      whoopOn() ? linkBox : null,
      h('button', { class: 'btn primary block', onclick: save }, 'Save session'),
      s.id ? h('button', { class: 'btn block danger', onclick: async () => {
        if (!(await confirmSheet('Delete session?', `Delete this ${s.activity.toLowerCase()} from ${shortDate(s.date)}?${s.whoop_id ? ' The WHOOP workout stays.' : ''}`))) return;
        await post('cardio/delete', { id: s.id }); toast('Session deleted'); location.hash = '#/train/cardio';
      } }, 'Delete session') : null));
}

/* ---------- progress ---------- */

let progRange = 365;
let progChart = 'weekly_distance';

export async function renderProgress(root) {
  root.replaceChildren(loading());
  await loadSummary();
  const from = progRange >= 99999 ? '2000-01-01' : new Date(Date.now() - progRange * 86400000).toISOString().slice(0, 10);
  const [st, meas, day] = await Promise.all([get('training/stats', { from }), get('measurements', { kind: 'vo2max' }).catch(() => ({ measurements: [] })), loadDaytime().catch(() => null)]);
  const { summary } = state;

  const rangeTabs = h('div', { class: 'segmented', role: 'tablist', 'aria-label': 'Range', style: { maxWidth: '280px' } },
    [[90, '3M'], [365, '1Y'], [99999, 'All']].map(([d, l]) => h('button', { role: 'tab', 'aria-selected': String(progRange === d), onclick: () => { progRange = d; renderProgress(root); } }, l)));

  const total = (v, unit, label, color) => h('div', { class: 'stat' },
    h('span', { class: 'num', style: { fontSize: '32px', color: color || 'inherit' } }, v, unit ? h('span', { class: 'unit' }, ` ${unit}`) : null), h('span', { class: 'label', style: { fontSize: '13px' } }, label));
  const vol = toDisplayW(st.strength.volume_kg);
  const totals = h('section', { class: 'card', 'aria-label': 'Totals' },
    h('div', { class: 'card-head' }, h('h2', null, 'Totals'), rangeTabs),
    h('div', { class: 'grid-2 totals-grid' },
      total(fmt0(toDist(st.cardio.distance_m)), distUnit(), 'run, walk, ride and more', 'var(--kcal)'),
      total(fmt0(st.cardio.duration_s / 3600), 'h', 'cardio time'),
      total(vol >= 1e6 ? `${(vol / 1e6).toFixed(2)}M` : fmt0(vol), wUnit(), 'total weight lifted'),
      total(fmt0(st.strength.workouts + st.cardio.sessions), '', `workouts (${st.strength.workouts} lifting, ${st.cardio.sessions} cardio)`)),
    st.cardio.by_activity.length ? h('div', { class: 'list' }, st.cardio.by_activity.map(a => h('div', { class: 'list-row' },
      h('span', { class: 'act-ic sm', 'aria-hidden': 'true' }, actIcon(a.activity)),
      h('div', { class: 'main' }, h('span', { class: 'title' }, a.activity), h('span', { class: 'small muted' }, `${a.sessions} session${a.sessions === 1 ? '' : 's'}, ${fmtHours(a.duration_s)}`)),
      a.distance_m ? h('span', { style: { fontWeight: 600 } }, fmtDist(a.distance_m)) : null))) : null);

  // Chart picker.
  const exOpts = st.exercises.filter(e => e.sessions >= 2).slice(0, 30);
  const chartBox = h('div');
  const sel = h('select', { class: 'input', id: 'pg-chart', style: { width: 'auto', height: '40px' } },
    h('option', { value: 'weekly_distance', selected: progChart === 'weekly_distance' }, `Weekly distance (${distUnit()})`),
    h('option', { value: 'weekly_time', selected: progChart === 'weekly_time' }, 'Weekly cardio time'),
    h('option', { value: 'weekly_volume', selected: progChart === 'weekly_volume' }, `Weekly weight lifted (${wUnit()})`),
    ...exOpts.map(e => h('option', { value: `ex:${e.exercise_id}`, selected: progChart === `ex:${e.exercise_id}` }, `${e.name}, estimated 1-rep max`)));
  const drawChart = async () => {
    progChart = sel.value;
    // Skip the empty weeks before your first logged training, but always show at least 12 weeks.
    const inRange = st.weeks.filter(w => w.week >= from || w.week >= st.weeks[Math.max(0, st.weeks.length - 12)].week);
    const firstActive = inRange.findIndex(w => w.distance_m || w.duration_s || w.volume_kg);
    const wk = inRange.slice(Math.max(0, Math.min(firstActive < 0 ? 0 : firstActive, inRange.length - 12)));
    const ticks = dateTicks(wk.map(w => w.week), 4);
    if (progChart === 'weekly_distance') chartBox.replaceChildren(chart({ n: wk.length, w: 640, h: 220, yMin: 0, bars: [{ values: wk.map(w => toDist(w.distance_m)), color: 'var(--kcal)' }], xLabels: ticks, yFormat: fmt0, label: `Weekly distance in ${distUnit()}` }));
    else if (progChart === 'weekly_time') chartBox.replaceChildren(chart({ n: wk.length, w: 640, h: 220, yMin: 0, bars: [{ values: wk.map(w => w.duration_s / 3600), color: 'var(--primary)' }], xLabels: ticks, yFormat: (v) => `${fmt1(v).replace('.0', '')}h`, label: 'Weekly cardio time in hours' }));
    else if (progChart === 'weekly_volume') chartBox.replaceChildren(chart({ n: wk.length, w: 640, h: 220, yMin: 0, bars: [{ values: wk.map(w => toDisplayW(w.volume_kg)), color: 'var(--primary)' }], xLabels: ticks, yFormat: (v) => (v >= 1000 ? `${fmt0(v / 1000)}k` : fmt0(v)), label: `Weekly weight lifted in ${wUnit()}` }));
    else {
      const id = +progChart.slice(3);
      chartBox.replaceChildren(loading());
      const hist = [...(await get('exercises/history', { id })).history].reverse().filter(x => x.date >= from);
      const best = hist.map(x => Math.max(0, ...x.sets.filter(s => !s.warmup).map(s => (s.weight_kg && s.reps ? s.weight_kg * (1 + Math.min(s.reps, 12) / 30) : 0))) || null);
      let run = 0;
      const prs = best.map(v => (v && v > run + 1e-9 ? (run = v, toDisplayW(v)) : null));
      const ex = st.exercises.find(e => e.exercise_id === id);
      chartBox.replaceChildren(hist.length > 1
        ? chart({ n: hist.length, w: 640, h: 220, lines: [{ values: best.map(toDisplayW), color: 'var(--primary)', endDot: true }], dots: [{ values: prs, color: 'var(--kcal)', r: 5 }],
            xLabels: dateTicks(hist.map(x => x.date), Math.min(4, hist.length)), yFormat: fmt0, label: `Estimated one-rep max for ${ex?.name} by session, with personal records marked` })
        : h('p', { class: 'note' }, 'Not enough sessions in this range.'),
        hist.length > 1 ? h('div', { class: 'legend' }, h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '5px', background: 'var(--kcal)' } }), 'New personal record')) : null);
    }
  };
  sel.addEventListener('change', drawChart);
  const chartCard = h('section', { class: 'card grow-3', 'aria-label': 'Progress chart' },
    h('div', { class: 'card-head' }, h('h2', null, 'Trend'), h('label', { class: 'sr', for: 'pg-chart' }, 'Chart'), sel), chartBox);
  drawChart();

  // Records.
  const rec = (name, when, val, href) => h(href ? 'a' : 'div', { class: 'list-row', href, style: href ? { textDecoration: 'none', color: 'inherit' } : null },
    h('div', { class: 'main' }, h('span', { class: 'title' }, name), h('span', { class: 'small muted' }, when)),
    h('span', { class: 'num', style: { fontSize: '22px' } }, val));
  const strengthRecs = st.exercises.filter(e => e.best_e1rm_kg).slice(0, 12).map(e =>
    rec(e.name, `${shortDate(e.best_e1rm_date)}, ${liftDisplay(e.best_e1rm_set.weight_kg)} x ${e.best_e1rm_set.reps}. Heaviest ${liftDisplay(e.heaviest_kg)} ${wUnit()} x ${e.heaviest_reps}`, `${liftDisplay(e.best_e1rm_kg)} ${wUnit()}`, `#/train/exercise/${e.exercise_id}`));
  // Timed exercises: the longest hold, and the most added weight held.
  strengthRecs.push(...st.exercises.filter(e => e.best_hold_s && !e.best_e1rm_kg).slice(0, 8).map(e =>
    rec(`${e.name}, longest hold`, `${shortDate(e.best_hold_date)}${e.heaviest_hold_kg ? `. Heaviest +${liftDisplay(e.heaviest_hold_kg)} ${wUnit()} for ${fmtHold(e.heaviest_hold_s)}` : ''}`, fmtHold(e.best_hold_s), `#/train/exercise/${e.exercise_id}`)));
  const cardioRecs = st.cardio_records.flatMap(a => [
    a.longest_distance ? rec(`Longest ${a.activity.toLowerCase()}`, shortDate(a.longest_distance.date), fmtDist(a.longest_distance.distance_m)) : null,
    a.best_pace ? rec(`Best ${SPEED.has(a.base_activity || a.activity) ? 'speed' : 'pace'}, ${a.activity.toLowerCase()}`, `${shortDate(a.best_pace.date)}, ${fmtDist(a.best_pace.distance_m)} in ${fmtDur(a.best_pace.duration_s)}`, fmtPace(a.base_activity || a.activity, a.best_pace.distance_m, a.best_pace.duration_s)) : null,
    a.longest_time && !a.longest_distance ? rec(`Longest ${a.activity.toLowerCase()}`, shortDate(a.longest_time.date), fmtHours(a.longest_time.duration_s)) : null,
    a.most_reps ? rec(`Most skips, ${a.activity.toLowerCase()}`, shortDate(a.most_reps.date), fmt0(a.most_reps.reps)) : null,
  ].filter(Boolean));

  const fitness = fitnessCards(day, meas.measurements);
  root.replaceChildren(
    pageHead('Training', 'Progress'),
    h('div', { class: 'stack' },
      trainSwitch('progress'),
      fitness.length ? h('div', { class: 'row' }, ...fitness) : null,
      h('div', { class: 'row' }, h('div', { class: 'grow-2 stack' }, totals), chartCard),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-3', 'aria-label': 'Strength records' }, h('h2', null, 'Strength records'),
          strengthRecs.length ? h('div', { class: 'list' }, strengthRecs) : h('p', { class: 'note' }, 'Log workouts to see your best lifts here.'),
          h('p', { class: 'note small' }, 'Estimated 1-rep max from your best working set (Epley formula).')),
        h('div', { class: 'grow-2 stack' },
          h('section', { class: 'card', 'aria-label': 'Cardio records' }, h('h2', null, 'Cardio records'),
            cardioRecs.length ? h('div', { class: 'list' }, cardioRecs) : h('p', { class: 'note' }, 'Log cardio with a distance to see your longest and fastest sessions.'),
            h('p', { class: 'note small' }, 'Best pace counts sessions of at least 1 km (0.6 mi).'))))));
}

/** Progress: VO2 max with weekly cardio minutes, heart rate recovery, and the day after drinking. */
function fitnessCards(day, manualVo2) {
  const out = [];
  const fit = day?.fitness;
  // VO2 max: Apple Watch readings, or ones entered on the Health screen.
  const vo2 = fit?.vo2?.length ? fit.vo2 : (manualVo2 || []).map(m => ({ date: m.date, value: m.value }));
  const weeks = fit?.cardio_weeks || [];
  if (vo2.length || weeks.some(w => w.minutes)) {
    const last = vo2[vo2.length - 1], first = vo2[0];
    const W = 358, H = 150, n = weeks.length || 12, bw = (W - 16) / n;
    const mMax = Math.max(60, ...weeks.map(w => w.minutes || 0)) * 1.15;
    const svg = h('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `12 weeks. Weekly cardio from ${weeks[0]?.minutes ?? 0} to ${weeks[n - 1]?.minutes ?? 0} minutes${vo2.length ? `; VO2 max estimate ${vo2.length > 1 ? `from ${fmt0(first.value)} to ${fmt0(last.value)}` : fmt0(last.value)}` : ''}.` });
    weeks.forEach((w, i) => { const hh = ((w.minutes || 0) / mMax) * 100; svg.append(h('rect', { x: 8 + i * bw + bw * 0.18, y: 128 - hh, width: bw * 0.64, height: hh, rx: 3, fill: 'var(--soft-primary)' })); });
    if (vo2.length && weeks.length) {
      const t0 = new Date(weeks[0].week + 'T00:00:00').getTime(), span = 84 * 86400000;
      const vals = vo2.map(v => v.value), lo = Math.min(...vals) - 1, hi = Math.max(...vals) + 1;
      const pts = vo2.map(v => [8 + Math.max(0, Math.min(1, (new Date(v.date + 'T12:00:00').getTime() - t0) / span)) * (W - 16), 16 + ((hi - v.value) / (hi - lo)) * 96]);
      svg.append(h('polyline', { points: pts.map(p => p.join(',')).join(' '), fill: 'none', stroke: 'var(--kcal)', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
      pts.forEach(p => svg.append(h('circle', { cx: p[0], cy: p[1], r: 3, fill: 'var(--kcal)' })));
    }
    if (weeks.length) [0, n - 1].forEach(i => svg.append(h('text', { x: 8 + i * bw + bw / 2, y: H - 4, 'text-anchor': i ? 'end' : 'start' }, new Date(weeks[i].week + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))));
    out.push(h('section', { class: 'card grow-2', 'aria-label': 'Cardio fitness' },
      h('span', { class: 'small muted' }, fit?.vo2?.length ? (appleOn() ? 'VO2 max estimate, Apple Watch' : 'VO2 max') : 'VO2 max'),
      h('div', { class: 'card-head', style: { alignItems: 'flex-end' } },
        h('span', { class: 'num', style: { fontSize: '40px' } }, last ? fmt0(last.value) : '-', h('span', { class: 'unit' }, ' ml/kg/min')),
        vo2.length > 1 ? h('span', { class: 'small', style: { fontWeight: 600 } }, `${last.value - first.value >= 0 ? '+' : '−'}${fmt1(Math.abs(last.value - first.value)).replace('.0', '')} in ${fmt0((new Date(last.date) - new Date(first.date)) / 604800000)} weeks`) : null),
      svg,
      h('div', { class: 'legend' },
        h('span', null, h('i', { style: { width: '14px', height: '3px', background: 'var(--kcal)' } }), 'VO2 max'),
        h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: 'var(--soft-primary)' } }), 'Cardio minutes a week')),
      h('p', { class: 'note small' }, 'Apple updates this from outdoor walks and runs only. Treadmill sessions count toward minutes but not the estimate.')));
  }
  // Heart rate recovery: the one-minute drop after hard sessions.
  const hrr = fit?.hrr || [];
  if (hrr.length >= 2) {
    const v = hrr.map(x => x.bpm);
    const a = v.slice(0, 4), b = v.slice(-4);
    const m = (x) => x.reduce((p, q) => p + q, 0) / x.length;
    out.push(h('section', { class: 'card grow-2', 'aria-label': 'Heart rate recovery' },
      h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Heart rate recovery'), h('span', { class: 'badge' }, `${v.length < 20 ? 'Early, ' : ''}${v.length} sessions`)),
      h('span', { class: 'small muted' }, 'Beats per minute your heart rate drops in the first minute after a hard session. Higher is fitter.'),
      chart({ n: v.length, w: 400, h: 130, dots: [{ values: v, color: 'var(--primary)', r: 4 }], xLabels: dateTicks(hrr.map(x => x.date), Math.min(3, v.length)), yFormat: fmt0, label: `${v.length} sessions. One-minute drop from about ${fmt0(m(a))} to ${fmt0(m(b))} beats per minute.` }),
      h('div', { class: 'grid-2' },
        h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '22px' } }, `${fmt0(m(b))} bpm`), h('span', { class: 'label' }, `Last ${b.length} sessions`)),
        h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '22px' } }, `${fmt0(m(a))} bpm`), h('span', { class: 'label' }, `First ${a.length} sessions`)))));
  }
  // The day after drinking.
  const dr = day?.drinking;
  if (dr && dr.heavy.nights >= 3 && dr.light.nights >= 5) {
    const row = (n, a, b) => h('div', { class: 'fuel-row' }, h('span', null, n), h('span', { class: 'num' }, a), h('span', { class: 'num' }, b));
    out.push(h('section', { class: 'card grow-2', 'aria-label': 'The day after drinking' },
      h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'The day after drinking'), h('span', { class: 'badge' }, `${dr.heavy.nights} nights with 3+`)),
      h('div', { class: 'fuel-table three' },
        h('div', { class: 'fuel-row head' }, h('span', null, 'Next day'), h('span', null, '0 to 1'), h('span', null, '3 or more')),
        row('Resting heart rate', dr.light.rhr ?? '-', dr.heavy.rhr ?? '-'),
        row('Session effort, 1 to 10', dr.light.effort ?? '-', dr.heavy.effort ?? '-'),
        row('Top sets against usual', dr.light.perf == null ? '-' : `${dr.light.perf >= 0 ? '' : '−'}${fmt1(Math.abs(dr.light.perf)).replace('.0', '')}%`, dr.heavy.perf == null ? '-' : `${dr.heavy.perf >= 0 ? '' : '−'}${fmt1(Math.abs(dr.heavy.perf)).replace('.0', '')}%`)),
      h('p', { class: 'note small' }, "From your drink counter, the watch's resting heart rate and your workout log. A pattern, not proof of cause.")));
  }
  return out;
}
