import { h, icon, fmt0, fmt1, todayISO, relDay, shortDate, openSheet, toast, confirmSheet, debounce, svgRing } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, wUnit, liftDisplay, fromDisplayW, toDisplayW, imperial, trendKgOn } from '../store.js';
import { pageHead, loading, foldCard } from '../components.js';
import { chart, dateTicks } from '../charts.js';
import { trainSwitch, renderCardio, renderCardioForm, renderProgress } from './cardio.js';
import { gripHandle, makeSortable } from '../sortable.js';
import { ring, unlockAudio, scheduleRestPush, cancelRestPush, playTone, alarmSettings } from '../restalarm.js';
import { fmtHold, parseHold, newHold, holdNow, advanceHold, stopHold, pauseHold, resumeHold, skipLead, extendHold } from '../hold.js';
import { CATEGORIES, MEASURES, LOAD_TYPES, LOAD_NAME, EQUIPMENT_ALL, EQUIPMENT_COMMON, MUSCLES, SIDES, cardType, measuresOf, loadOf, loadColumn, measureColumn,
  rowToSet, rowFilled, setToRow, setText, bands as myBands, heightUnit } from '../exmodel.js';
import { openRoundTimer } from './roundtimer.js';
import { stationPhases, roundPhases, emomPhases, amrapPhases, forTimePhases } from '../rounds.js';
import { circuitSheet, circuitCard, entryPanel, moveLog, countField, showUnfinished, workFor, rowsFor, timingText, loadFor, gearText, savedCircuit, renderCircuitHistory, dropCircuitInfo, circuitLine, circuitMoveCard, unitOf, equipFilter, byEquip } from './circuit.js';

const ACTIVE_KEY = 'ff_active_workout_v1';
const histCache = new Map();
let exercisesCache = null;

const readActive = () => { try { return JSON.parse(localStorage.getItem(ACTIVE_KEY) || 'null'); } catch { return null; } };
const writeActive = (w) => { try { if (w) localStorage.setItem(ACTIVE_KEY, JSON.stringify(w)); else localStorage.removeItem(ACTIVE_KEY); } catch {} };
const e1rm = (kg, reps) => (kg && reps ? kg * (1 + Math.min(reps, 12) / 30) : null);

async function exercises(force = false) {
  if (!exercisesCache || force) exercisesCache = (await get('exercises')).exercises;
  return exercisesCache;
}
async function history(id) {
  if (!histCache.has(id)) histCache.set(id, get('exercises/history', { id }).then(r => r.history).catch(() => []));
  return histCache.get(id);
}

export async function render(root, params) {
  await loadSummary();
  const [a, b, c] = params;
  if (a === 'cardio') {
    if (b === 'new') return renderCardioForm(root);
    if (b === 'whoop' && c) return renderCardioForm(root, { whoopId: decodeURIComponent(c) });
    if (b && /^\d+$/.test(b)) return renderCardioForm(root, { id: +b });
    return renderCardio(root);
  }
  if (a === 'progress') return renderProgress(root);
  if (a === 'records') return (await import('./records.js')).render(root, params.slice(1));
  if (['output', 'load', 'muscles', 'next', 'endurance', 'benchmark'].includes(a)) return (await import('./analytics.js')).render(root, a);
  if (a === 'stretch') return (await import('./stretch.js')).render(root, params.slice(1));
  if (a === 'schedule') return (await import('./schedule.js')).render(root);
  if (a === 'calendar') return (await import('./calendar.js')).render(root);
  if (a === 'blocks') return (await import('./blocks.js')).render(root, params.slice(1));
  if (a === 'new') { const q = new URLSearchParams(location.hash.split('?')[1] || ''); return startWorkout(root, q.get('routine'), { noWarm: q.has('nowarm'), cooldown: q.get('cooldown') }); }
  if (a === 'active') return renderActive(root);
  if (a === 'exercise' && b) return renderExercise(root, +b);
  if (a === 'circuit' && b) return renderCircuitHistory(root, b);
  if (a && /^\d+$/.test(a)) return renderSaved(root, +a);
  if (a === 'strength') return renderList(root);
  return (await import('./trainhome.js')).render(root);
}

/* ---------- list ---------- */

async function renderList(root) {
  const [routinesRes, wk, exs] = await Promise.all([get('routines'), get('workouts', { from: shiftDate(-90) }), exercises()]);
  const exName = Object.fromEntries(exs.map(e => [e.id, e.name]));
  const active = readActive();
  // Cardio from WHOOP lives on the Cardio tab; here WHOOP only adds strain to lifting days.
  const items = wk.workouts.map(w => ({ kind: 'lift', date: w.date, w })).sort((p, q) => (p.date < q.date ? 1 : -1));
  const strainByDate = {};
  wk.whoop.forEach(x => { if (x.strength) strainByDate[x.date] = x.strain; });

  root.replaceChildren(
    pageHead('Training', 'Strength', [h('a', { class: 'btn sm primary', href: '#/train/new' }, 'Empty workout')]),
    h('div', { class: 'stack' },
      trainSwitch('strength'),
      active ? h('a', { class: 'linkcard', href: '#/train/active' },
        h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
          h('span', { style: { fontWeight: 600 } }, `Resume ${active.name}`),
          h('span', { class: 'small muted' }, `Started ${new Date(active.started_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`)),
        icon('right', 20)) : null,
      h('div', { class: 'row' },
        h('section', { class: 'card grow-2', 'aria-label': 'Routines' },
          h('div', { class: 'card-head' }, h('h2', null, 'Routines'), h('button', { class: 'btn sm ghost', onclick: () => editRoutine(null, exs, () => renderList(root)) }, 'New routine')),
          routinesRes.routines.length ? h('div', { class: 'list' }, routinesRes.routines.map(r => h('div', { class: 'list-row' },
            h('div', { class: 'main' }, h('span', { class: 'title' }, r.name), h('span', { class: 'small muted' }, [...r.exercise_ids.map(id => exName[id]).filter(Boolean), ...(r.blocks || []).map(c => `${c.name || 'Circuit'} (circuit)`)].join(', '))),
            h('button', { class: 'btn sm ghost', 'aria-label': `Edit ${r.name}`, onclick: () => editRoutine(r, exs, () => renderList(root)) }, 'Edit'),
            h('a', { class: 'btn sm', href: `#/train/new?routine=${r.id}` }, 'Start'))))
            : h('p', { class: 'note' }, 'Save the exercises you repeat as a routine to start them in one tap.')),
        h('div', { class: 'grow-3 stack' }, foldCard({ key: 'strength-history', title: 'Last 90 days', label: 'History', summary: `${items.length} session${items.length === 1 ? '' : 's'}` },
          items.length ? h('div', { class: 'list' }, items.map(it =>
            h('a', { class: 'list-row', href: `#/train/${it.w.id}`, style: { textDecoration: 'none', color: 'inherit' } },
              h('div', { class: 'main' }, h('span', { class: 'title' }, it.w.name),
                h('span', { class: 'small muted' }, `${relDay(it.w.date)}${it.w.duration_min ? `, ${it.w.duration_min} min` : ''}, ${it.w.set_count} sets, ${fmt0(toDisplayW(it.w.volume_kg))} ${wUnit()} volume`)),
              strainByDate[it.date] != null ? h('span', { class: 'small muted' }, `Strain ${fmt1(strainByDate[it.date])}`) : null)))
            : h('p', { class: 'note' }, 'No lifting sessions yet. Start a routine or an empty workout.')))),
      foldCard({ key: 'strength-exercises', title: 'Exercises', summary: String(exs.length), open: false,
        action: h('button', { class: 'btn sm ghost', onclick: () => editExercise(null, () => { exercisesCache = null; renderList(root); }) }, 'New exercise') },
        h('div', { class: 'pills' }, exs.map(e => h('a', { class: 'pill', href: `#/train/exercise/${e.id}`, style: { display: 'inline-flex', alignItems: 'center', textDecoration: 'none', color: 'inherit' } }, e.name))))));
}

function shiftDate(days) { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10); }

export const EQUIPMENT = ['Barbell', 'Dumbbell', 'Kettlebell', 'Machine', 'Cable', 'Resistance band', 'Bodyweight', 'Smith machine', 'EZ bar', 'Trap bar', 'Other'];
export const KINDS = [['lift', 'Lift', 'Counts toward lifting volume'], ['plyo', 'Plyometric', 'Jumps, throws, swings. Not in volume'],
  ['core', 'Core', 'Planks, crunches, leg raises. Not in volume'], ['carry', 'Carry', 'Farmer, suitcase, yoke. Not in volume'],
  ['olympic', 'Olympic', 'Cleans, snatches, jerks. Counts toward volume'], ['mobility', 'Mobility', 'Drills and stretches. Not in volume'], ['other', 'Other', 'Not in volume']];
export const KIND_NAME = Object.fromEntries(KINDS.map(([k, n]) => [k, n]));

/** Equipment that starts from an empty bar, for warm-up ramps. */
const BAR_KG = { Barbell: 20.4, 'Smith machine': 0, 'EZ bar': 9, 'Trap bar': 25 };

function chipGroup(options, selected, { multi = false, label, onChange }) {
  const box = h('div', { class: 'chips', role: multi ? 'group' : 'radiogroup', 'aria-label': label });
  const draw = () => box.replaceChildren(...options.map(([k, l]) => h('button', {
    type: 'button', class: 'chip', [multi ? 'aria-pressed' : 'aria-checked']: String(multi ? selected.has(k) : selected === k), role: multi ? null : 'radio',
    onclick: () => { if (multi) { selected.has(k) ? selected.delete(k) : selected.add(k); } else selected = k; draw(); onChange?.(multi ? selected : k); },
  }, l)));
  draw();
  return box;
}

const HOLDS = [20, 30, 45, 60, 90];
export const isTimed = (ex) => ex?.measure === 'time';
/** Time per set (as many reps as you can in a set time) works for anything counted in reps. */
const canTimeSets = (ex) => !!ex && !isTimed(ex) && measuresOf(ex).includes('reps');
const SET_TIMER = { work_s: 60, rest_s: 60 };
const setTimerText = (t) => `${fmtHold(t.work_s)} a set${t.rest_s ? `, ${fmtHold(t.rest_s)} rest` : ', no rest'}`;
/** The two time boxes for time per set; they write into `t`. */
const setTimerFields = (t, onChange) => h('div', { class: 'grid-2 set-times' }, [['work_s', 'Time per set, m:ss'], ['rest_s', 'Rest between sets']].map(([k, label]) =>
  h('label', { class: 'field' }, label, h('input', { class: 'input', inputmode: 'text', value: fmtHold(t[k]) || '0:00', 'aria-label': label,
    oninput: (e) => { const v = parseHold(e.target.value); if (k === 'rest_s') t[k] = v || 0; else if (v) t[k] = v; onChange?.(); }, onblur: (e) => { e.target.value = fmtHold(t[k]) || '0:00'; } }))));
/** "0:45" or "0:52 at +25 lb". */
const holdText = (s, short = false) => `${fmtHold(s.duration_s) || '-'}${s.weight_kg ? ` at +${liftDisplay(s.weight_kg)}${short ? '' : ` ${wUnit()}`}` : ''}`;

/** What an exercise feeds, in words, for the editor: volume, records and Output. */
function countsToward({ category, load, measures, muscle, secondary }) {
  const bits = [];
  const vol = ['Strength', 'Olympic'].includes(category) && ['external', 'machine'].includes(load);
  if (muscle) bits.push(`${muscle} sets${secondary.length ? ` (${secondary.map(x => x.toLowerCase()).join(' and ')} at half)` : ''}`);
  if (vol) bits.push('weight volume');
  if (['bodyweight', 'bw_plus', 'assisted'].includes(load)) bits.push(load === 'bw_plus' ? 'bodyweight volume, plus the added weight' : load === 'assisted' ? 'bodyweight volume, less the assistance' : 'bodyweight volume');
  if (category === 'Plyometric') bits.push('foot contacts');
  bits.push('Output, muscles');
  const rec = {
    external: 'best estimated max', bw_plus: 'most reps, most reps at each added weight, heaviest added', bodyweight: 'most reps in a set',
    assisted: 'least assistance for your reps', band: 'heaviest band', machine: 'highest level', none: 'best of each measure',
  }[load];
  const m = measures.filter(x => x !== 'reps');
  bits.push(`Records: ${m.includes('height') ? 'highest' : m.includes('rounds') ? 'most rounds' : m.includes('calories') ? 'most calories a minute' : m.includes('distance') && m.includes('time') ? 'fastest at a distance' : m.includes('time') && measures.length === 1 ? 'longest hold' : rec}`);
  return bits.join(' · ');
}

function editExercise(ex, onDone) {
  let category = ex?.category || 'Strength';
  let measures = [...(ex?.measures?.length ? ex.measures : [ex?.measure === 'time' ? 'time' : 'reps'])];
  let load = ex?.load_type || 'external';
  let equip = new Set(ex?.equip_list?.length ? ex.equip_list : ex?.equipment ? [ex.equipment] : []);
  let secondary = new Set(ex?.secondary || []);
  let sides = ex?.sides || (ex?.per_side ? 'each' : 'both');
  let showAllEquip = [...equip].some(e => !EQUIPMENT_COMMON.includes(e));
  let holdChoice = ex?.hold_s == null ? '' : HOLDS.includes(ex.hold_s) ? String(ex.hold_s) : 'other';
  const muscles = ex?.muscle && !MUSCLES.includes(ex.muscle) ? [ex.muscle, ...MUSCLES] : MUSCLES;
  const box = h('div', { class: 'stack', style: { gap: '18px' } });
  const nameIn = h('input', { id: 'ex-name', required: true, value: ex?.name || '' });
  const muscleSel = h('select', { id: 'ex-m', onchange: () => draw() }, h('option', { value: '' }, 'Choose'), muscles.map(m => h('option', { value: m, selected: ex?.muscle === m }, m)));
  const loIn = h('input', { id: 'ex-lo', inputmode: 'numeric', value: ex?.rep_lo ?? '', placeholder: '8', 'aria-label': 'Rep range from' });
  const hiIn = h('input', { id: 'ex-hi', inputmode: 'numeric', value: ex?.rep_hi ?? '', placeholder: '12', 'aria-label': 'Rep range to' });
  const shareIn = h('input', { id: 'ex-share', type: 'number', min: 10, max: 150, step: 5, value: Math.round((ex?.bw_share ?? 0.7) * 100), 'aria-label': 'Bodyweight share, percent' });
  const otherIn = h('input', { class: 'input', id: 'ex-hold', inputmode: 'numeric', placeholder: 'Like 1:15', 'aria-label': 'Usual hold, minutes and seconds',
    value: holdChoice === 'other' ? fmtHold(ex.hold_s) : '', hidden: holdChoice !== 'other' });
  const chip = (on, label, onclick, role = 'checkbox') => h('button', { type: 'button', class: 'chip', role, 'aria-checked': String(on), onclick }, label);
  const section = (title, hint, ...kids) => h('div', { class: 'field' }, h('span', null, title, hint ? h('span', { class: 'tiny muted', style: { fontWeight: 400, marginLeft: '6px' } }, hint) : null), ...kids);
  function draw() {
    const timed = measures.includes('time');
    box.replaceChildren(...[
      h('label', { class: 'field', for: 'ex-name' }, 'Name', nameIn),
      section('Category', null, h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Category' },
        CATEGORIES.map(c => chip(category === c, c, () => { category = c; draw(); }, 'radio')))),
      section('Each set records', 'pick up to 2', h('div', { class: 'chips', role: 'group', 'aria-label': 'Each set records' },
        MEASURES.map(([k, n, eg]) => h('button', { type: 'button', class: 'chip measure-chip', 'aria-pressed': String(measures.includes(k)), onclick: () => {
          if (measures.includes(k)) { if (measures.length > 1) measures = measures.filter(x => x !== k); }
          else measures = [...measures, k].slice(-2);
          draw();
        } }, n, h('span', { class: 'tiny' }, eg))))),
      measures.includes('reps') ? h('div', { class: 'field' }, h('span', null, 'Rep range'),
        h('div', { class: 'rep-range' }, h('span', { class: 'small muted' }, 'from'), loIn, h('span', { class: 'small muted' }, 'to'), hiIn),
        h('span', { class: 'tiny muted', style: { fontWeight: 400 } }, 'Hit the top on every working set and Next steps suggests the next weight, band or harder version.')) : null,
      timed ? section('Usual time', null, chipGroup([...HOLDS.map(x => [String(x), fmtHold(x)]), ['other', 'Other']], holdChoice, { label: 'Usual time', onChange: (v) => { holdChoice = v; otherIn.hidden = v !== 'other'; if (v === 'other') otherIn.focus(); } }), otherIn) : null,
      section('Load', null, h('div', { class: 'load-cards', role: 'radiogroup', 'aria-label': 'Load' },
        LOAD_TYPES.map(([k, n, d]) => h('button', { type: 'button', role: 'radio', class: 'load-card', 'aria-checked': String(load === k), onclick: () => { load = k; draw(); } },
          h('span', { class: 'lc-ring', 'aria-hidden': 'true' }), h('span', { class: 'main' }, h('span', { class: 'title' }, n), h('span', { class: 'tiny muted' }, d)))))),
      ['bodyweight', 'bw_plus', 'assisted'].includes(load) ? h('div', { class: 'field' }, h('label', { for: 'ex-share' }, 'Bodyweight share'),
        h('div', { class: 'rep-range' }, shareIn, h('span', { class: 'small muted' }, '%')),
        h('span', { class: 'tiny muted', style: { fontWeight: 400 } }, 'Used for bodyweight volume. Pull-up 100%, push-up about 65%.')) : null,
      load === 'band' ? h('a', { class: 'small', href: '#/settings/bands', style: { fontWeight: 600 } }, 'Edit your bands') : null,
      section('Equipment', 'any that apply', h('div', { class: 'chips', role: 'group', 'aria-label': 'Equipment' },
        (showAllEquip ? EQUIPMENT_ALL : EQUIPMENT_COMMON).map(e => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(equip.has(e)), onclick: () => { equip.has(e) ? equip.delete(e) : equip.add(e); draw(); } }, e)),
        showAllEquip ? null : h('button', { type: 'button', class: 'chip ghost-chip', onclick: () => { showAllEquip = true; draw(); } }, `All ${EQUIPMENT_ALL.length}`))),
      h('label', { class: 'field', for: 'ex-m' }, 'Main muscle', muscleSel),
      section('Also works', 'counted as half a set', h('div', { class: 'chips', role: 'group', 'aria-label': 'Also works' },
        MUSCLES.filter(m => m !== muscleSel.value).map(m => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(secondary.has(m)), onclick: () => { secondary.has(m) ? secondary.delete(m) : secondary.add(m); draw(); } }, m)))),
      section('Sides', null, h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Sides' },
        SIDES.map(([k, n]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(sides === k), onclick: () => { sides = k; draw(); } }, n)))),
      h('div', { class: 'counts-box' }, h('span', { class: 'tiny muted', style: { fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' } }, 'Counts toward'),
        h('span', { class: 'small' }, countsToward({ category, load, measures, muscle: muscleSel.value, secondary: [...secondary].filter(m => m !== muscleSel.value) })))].filter(Boolean));
  }
  draw();
  const s = openSheet({
    title: ex ? 'Edit exercise' : 'New exercise',
    tall: true,
    body: h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      const timed = measures.includes('time');
      const hold_s = !timed ? null : holdChoice === 'other' ? parseHold(otherIn.value) : holdChoice ? +holdChoice : null;
      if (timed && holdChoice === 'other' && otherIn.value.trim() && !hold_s) { toast('Enter the time like 1:15', 'error'); otherIn.focus(); return; }
      const num = (el) => (el.value.trim() === '' ? null : +el.value);
      try {
        const r = await post('exercises/save', { id: ex?.id, name: nameIn.value, muscle: muscleSel.value, category, measures, load_type: load, equip_list: [...equip],
          secondary: [...secondary].filter(m => m !== muscleSel.value), sides, hold_s, rep_lo: num(loIn), rep_hi: num(hiIn),
          bw_share: shareIn.value ? +shareIn.value / 100 : null });
        s.close(); toast('Exercise saved'); exercisesCache = null; onDone?.(r.exercise);
      } catch (err) { toast(err.message, 'error'); }
    } },
      box,
      h('button', { class: 'btn primary block', type: 'submit' }, 'Save exercise'),
      ex ? h('button', { class: 'btn block danger', type: 'button', onclick: async () => {
        if (!(await confirmSheet('Delete exercise?', 'It disappears from pickers. Past workouts keep it.'))) return;
        await post('exercises/delete', { id: ex.id }); s.close(); onDone?.(null);
      } }, 'Delete exercise') : null),
  });
}

/**
 * Warm-up ramp toward a working weight (display units): the empty bar for 10, then 40%, 60% and 80%
 * for 5, 3 and 2, rounded to 5 lb or 2.5 kg. Steps that would be no heavier than the one before are dropped.
 */
export function warmupRamp(work, equipment) {
  const lb = imperial();
  const step = lb ? 5 : 2.5;
  const round = (v) => Math.round(v / step) * step;
  const barKg = BAR_KG[equipment];
  const bar = barKg ? (lb ? { 'Barbell': 45, 'EZ bar': 20, 'Trap bar': 55 }[equipment] : { 'Barbell': 20, 'EZ bar': 10, 'Trap bar': 25 }[equipment]) : 0;
  const out = [];
  if (!work || work <= 0) return out;
  if (bar && work > bar * 1.25) out.push({ w: bar, r: 10 });
  for (const [pct, reps] of [[0.4, 5], [0.6, 3], [0.8, 2]]) {
    const w = round(work * pct);
    const prev = out.length ? out[out.length - 1].w : 0;
    if (w > prev && w < work && w > bar) out.push({ w, r: reps });
  }
  return out;
}

/**
 * A time-per-move circuit from routine exercises: as many rounds as the most sets any of them has, each move with
 * its own time (its time per set, or a hold's length) and the weight of its first working set (last time's when none is planned, 0 for a move done without weight).
 */
function circuitFromItems(picked, byId) {
  const mode = (xs) => [...new Set(xs)].sort((a, b) => xs.filter(x => x === b).length - xs.filter(x => x === a).length)[0];
  const rows = picked.map(it => {
    const ex = byId[it.id], work = it.sets.filter(s => !s.warmup);
    const w = parseFloat(String(work.find(s => s.w !== '')?.w ?? '').replace(',', '.'));
    return { ex, sets: work.length, secs: it.timer?.work_s || (isTimed(ex) ? parseHold(work[0]?.t) || ex.hold_s : null) || null, kg: w > 0 ? fromDisplayW(String(w)) : ex.last?.weight_kg || 0, equip: ex.equip_list?.[0] || ex.equipment };
  });
  const usual = mode(rows.map(x => x.secs).filter(Boolean)) || SET_TIMER.work_s;
  const load = mode(rows.map(x => x.kg).filter(Boolean)) ?? null;
  const gear = rows.map(x => x.equip).filter(e => EQUIPMENT_ALL.includes(e) && e !== 'Bodyweight');
  const equip = mode(gear) || (load ? 'Weight plate' : 'Bodyweight');
  const same = rows.every(x => Math.abs(x.kg - (load || 0)) < 0.05);
  const rests = picked.map(it => it.timer?.rest_s).filter(x => x != null);
  return { format: 'stations', name: '', rounds: Math.max(0, ...rows.map(x => x.sets)) || 3, work_s: usual, move_rest_s: 10, rest_s: rests.length ? Math.max(...rests) : SET_TIMER.rest_s, track: 'per_move',
    equipment: equip, load_kg: load, same_load: same,
    items: rows.map(x => ({ exercise_id: x.ex.id, name: x.ex.name, unit: unitOf(x.ex), ...(x.secs && x.secs !== usual ? { work_s: x.secs } : {}), ...(same ? {} : { load_kg: x.kg }) })) };
}

function editRoutine(r, exs, onDone) {
  const byId = Object.fromEntries(exs.map(e => [e.id, e]));
  // Each exercise with its planned sets in display units. No sets planned means the workout fills them from last time.
  const items = (r?.exercise_ids || []).map((id, i) => ({
    id, open: false, timer: r?.plan?.[i]?.timer ? { ...r.plan[i].timer } : null,
    sets: (r?.plan?.[i]?.sets || []).map(s => ({ w: s.weight_kg == null ? '' : liftDisplay(s.weight_kg), r: s.reps == null ? '' : String(s.reps), t: fmtHold(s.duration_s), warmup: !!s.warmup })),
  }));
  const timed = (it) => isTimed(byId[it.id]);
  // Circuits planned in the routine, before or after its exercises.
  const circuits = (r?.blocks || []).map(c => ({ ...c, first: (c.at ?? 1) === 0 && (r?.exercise_ids || []).length > 0 }));
  openSheet({
    title: r ? 'Edit routine' : 'New routine',
    tall: true,
    body: (sheet) => {
      const nameIn = h('input', { id: 'rt-name', value: r?.name || '', required: true });
      const list = h('div', { class: 'stack routine-items', style: { gap: '10px' } });
      let picking = null; // ticking exercises to combine into a circuit: a Set of items, in the order they're listed
      const workOf = (it) => Math.max(0, ...it.sets.filter(s => !s.warmup).map(s => parseFloat(s.w) || 0));
      const summary = (it) => {
        const work = it.sets.filter(s => !s.warmup);
        if (it.timer) { const w = workOf(it); return `${work.length ? `${work.length} × ${fmtHold(it.timer.work_s)}, max reps` : `${fmtHold(it.timer.work_s)} a set, max reps, sets from last time`}${w ? ` at ${w}` : ''}`; }
        if (!work.length) return 'Sets from last time';
        if (timed(it)) {
          const ts = [...new Set(work.map(s => s.t || '-'))], w = workOf(it);
          return `${work.length} × ${ts.length === 1 ? ts[0] : ts.join('/')}${w ? ` at +${w} ${wUnit()}` : ''}${byId[it.id]?.per_side ? ' each side' : ''}`;
        }
        const reps = [...new Set(work.map(s => s.r || '-'))];
        const w = workOf(it);
        const warm = it.sets.length - work.length;
        return `${work.length} × ${reps.length === 1 ? reps[0] : reps.join('/')}${w ? ` at ${w}` : ''}${warm ? `, ${warm} warm-up${warm === 1 ? '' : 's'}` : ''}`;
      };
      const addRamp = (it) => {
        const ex = byId[it.id];
        const ramp = warmupRamp(workOf(it), ex?.equipment);
        if (!ramp.length) { toast('Set a working weight first', 'error'); return; }
        it.sets = [...ramp.map(x => ({ w: String(x.w), r: String(x.r), warmup: true })), ...it.sets.filter(s => !s.warmup)];
        it.open = true; draw();
      };
      // Rows carry their position as the key, so duplicates of one exercise reorder correctly.
      const draw = () => { drawPick(); list.replaceChildren(...items.map((it, i) => {
        const ex = byId[it.id];
        const name = ex?.name || 'Exercise';
        if (picking) return h('label', { class: 'ritem check-row pick-row' },
          h('input', { type: 'checkbox', checked: picking.has(it), disabled: !ex, 'aria-label': `Add ${name} to the circuit`, onchange: (e) => { if (e.target.checked) picking.add(it); else picking.delete(it); drawPick(); } }),
          h('span', { class: 'main' }, h('span', { class: 'title' }, name), h('span', { class: 'small muted' }, summary(it))));
        const sumEl = h('span', { class: 'small muted' }, summary(it));
        const head = h('div', { class: 'ritem-head' },
          gripHandle(name),
          h('button', { class: 'ritem-toggle', 'aria-expanded': String(it.open), onclick: () => { it.open = !it.open; draw(); } },
            h('span', { class: 'title' }, name), sumEl),
          ex?.equipment ? h('span', { class: 'tag primary' }, ex.equipment) : null,
          h('button', { class: 'icon-btn', 'aria-label': `Remove ${name}`, onclick: () => { items.splice(i, 1); draw(); } }, icon('close', 18)));
        const body = [];
        if (it.open && timed(it)) {
          let n = 0;
          body.push(h('div', { class: 'plan-grid head' }, h('span', null, 'Set'), h('span', null, 'Hold'), h('span', null, `Added ${wUnit()}`), h('span')));
          it.sets.forEach((s, si) => {
            const label = String(++n);
            const tIn = h('input', { inputmode: 'numeric', value: s.t, placeholder: fmtHold(ex?.hold_s) || '0:45', 'aria-label': `Set ${label} hold`, oninput: (e) => { s.t = e.target.value; },
              onblur: (e) => { const v = parseHold(e.target.value); if (v) { s.t = fmtHold(v); e.target.value = s.t; } } });
            const wIn = h('input', { inputmode: 'decimal', value: s.w, placeholder: 'None', 'aria-label': `Set ${label} added weight in ${wUnit()}`, oninput: (e) => { s.w = e.target.value; } });
            body.push(h('div', { class: 'plan-grid' }, h('span', { class: 'set-n' }, label), tIn, wIn,
              h('button', { class: 'icon-btn', 'aria-label': `Remove set ${label}`, onclick: () => { it.sets.splice(si, 1); draw(); } }, icon('close', 16))));
          });
          body.push(h('span', { class: 'tiny muted' }, 'Type 45 for 0:45, or 130 for 1:30.'));
          body.push(h('button', { class: 'btn sm dashed', onclick: () => { const last = it.sets[it.sets.length - 1]; it.sets.push({ t: last?.t || fmtHold(ex?.hold_s), w: last?.w || '', r: '', warmup: false }); draw(); } }, 'Add set'));
        } else if (it.open) {
          let n = 0;
          if (canTimeSets(ex)) body.push(h('label', { class: 'check-row' }, h('span', { class: 'main' }, h('span', { class: 'title' }, 'Time per set'), h('span', { class: 'tiny muted' }, 'As many reps as you can before the timer ends')),
            h('input', { type: 'checkbox', role: 'switch', class: 'switch', 'aria-label': `Time per set for ${name}`, checked: !!it.timer, onchange: (e) => { it.timer = e.target.checked ? { ...SET_TIMER } : null; if (it.timer && !it.sets.some(s => !s.warmup)) it.sets.push(...Array.from({ length: 3 }, () => ({ w: '', r: '', warmup: false }))); draw(); } })));
          if (it.timer) body.push(setTimerFields(it.timer, () => { sumEl.textContent = summary(it); }));
          body.push(h('div', { class: 'plan-grid head' }, h('span', null, 'Set'), h('span', null, wUnit()), h('span', null, 'Reps'), h('span')));
          it.sets.forEach((s, si) => {
            const label = s.warmup ? 'W' : String(++n);
            const wIn = h('input', { inputmode: 'decimal', value: s.w, 'aria-label': `${s.warmup ? 'Warm-up' : `Set ${label}`} weight in ${wUnit()}`, oninput: (e) => { s.w = e.target.value; } });
            const rIn = h('input', { inputmode: 'numeric', value: s.r, 'aria-label': `${s.warmup ? 'Warm-up' : `Set ${label}`} reps`, oninput: (e) => { s.r = e.target.value; } });
            body.push(h('div', { class: 'plan-grid' + (s.warmup ? ' warm' : '') },
              h('span', { class: 'set-n' }, label), wIn, it.timer && !s.warmup ? h('span', { class: 'small muted', style: { textAlign: 'center' } }, 'Max') : rIn,
              h('button', { class: 'icon-btn', 'aria-label': `Remove ${s.warmup ? 'warm-up' : `set ${label}`}`, onclick: () => { it.sets.splice(si, 1); draw(); } }, icon('close', 16))));
          });
          body.push(h('div', { class: 'grid-2' },
            h('button', { class: 'btn sm dashed', onclick: () => { const last = it.sets.filter(x => !x.warmup).pop(); it.sets.push({ w: last?.w || '', r: last?.r || '', warmup: false }); draw(); } }, 'Add set'),
            h('button', { class: 'btn sm dashed', onclick: () => { const firstWork = it.sets.findIndex(x => !x.warmup); it.sets.splice(firstWork < 0 ? it.sets.length : firstWork, 0, { w: '', r: '', warmup: true }); draw(); } }, 'Add warm-up')));
          if (workOf(it) && !it.sets.some(x => x.warmup)) body.push(h('button', { class: 'btn sm soft', onclick: () => addRamp(it) }, icon('ramp', 16), `Add warm-ups from ${workOf(it)} ${wUnit()}`));
          else if (workOf(it)) body.push(h('span', { class: 'tiny muted' }, `Warm-ups ramp ${BAR_KG[ex?.equipment] ? 'from the bar: ' : ''}40%, 60%, 80% of ${workOf(it)}, rounded to ${imperial() ? '5 lb' : '2.5 kg'}.`));
        } else if (!timed(it) && workOf(it) && !it.sets.some(x => x.warmup)) {
          body.push(h('button', { class: 'btn sm soft', onclick: () => addRamp(it) }, icon('ramp', 16), `Add warm-ups from ${workOf(it)} ${wUnit()}`));
        }
        return h('section', { class: 'ritem sort-row', 'data-key': String(i), 'data-label': name }, head, ...body);
      })); };
      const pickBox = h('div', { class: 'stack', style: { gap: '8px' } });
      const makeCircuit = () => {
        const chosen = items.filter(it => picking.has(it)), ids = chosen.map(it => it.id);
        if (chosen.length < 2) { toast('Tick at least two exercises', 'error'); return; }
        if (new Set(ids).size < ids.length) { toast('A circuit can have each exercise once. Untick the repeat.', 'error'); return; }
        const before = items.indexOf(chosen[chosen.length - 1]) < chosen.length; // they were at the top of the routine
        // The exercises leave the list only when the circuit is saved.
        circuitSheet({ block: circuitFromItems(chosen, byId), title: 'New circuit', pick: pickExercise, onSave: (c) => {
          chosen.forEach(it => items.splice(items.indexOf(it), 1));
          circuits.push({ ...c, first: before && items.length > 0 }); picking = null; draw(); drawCircuits();
          toast('Circuit made. Save the routine to keep it.');
        } });
      };
      const drawPick = () => pickBox.replaceChildren(...(picking ? [
        h('p', { class: 'note small' }, 'Tick the exercises, in the order shown. Times, sets and weights carry over; warm-ups and planned reps don\'t.'),
        h('div', { class: 'grid-2' }, h('button', { class: 'btn', onclick: () => { picking = null; draw(); } }, 'Cancel'),
          h('button', { class: 'btn primary', disabled: picking.size < 2, onclick: makeCircuit }, picking.size ? `Make circuit (${picking.size})` : 'Make circuit'))]
        : items.length > 1 ? [h('button', { class: 'btn block', onclick: () => { picking = new Set(); draw(); } }, icon('check', 18), 'Make a circuit from these')] : []));
      makeSortable(list, { onChange: (keys) => { const next = keys.map(k => items[+k]); items.splice(0, items.length, ...next); draw(); } });
      draw();
      const circList = h('div', { class: 'stack', style: { gap: '10px' } });
      const drawCircuits = () => circList.replaceChildren(...circuits.map((c, i) => h('section', { class: 'ritem', 'aria-label': `Circuit ${c.name}` },
        h('div', { class: 'ritem-head' },
          h('span', { class: 'circ-badge', 'aria-hidden': 'true' }, icon('timer', 16)),
          h('button', { class: 'ritem-toggle', onclick: () => circuitSheet({ block: c, pick: pickExercise, onSave: (nc) => { circuits[i] = { ...nc, first: c.first }; drawCircuits(); }, onRemove: () => { circuits.splice(i, 1); drawCircuits(); } }) },
            h('span', { class: 'title' }, c.name || 'Circuit'),
            h('span', { class: 'small muted' }, `${timingText(c)} · ${(c.items || []).length} move${(c.items || []).length === 1 ? '' : 's'} · ${gearText(c.equipment, c.load_kg)}`)),
          h('button', { class: 'icon-btn', 'aria-label': `Remove ${c.name || 'circuit'}`, onclick: () => { circuits.splice(i, 1); drawCircuits(); } }, icon('close', 18))),
        items.length ? h('label', { class: 'check-row small' }, h('span', null, 'Do it before the exercises'),
          h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !!c.first, onchange: (e) => { c.first = e.target.checked; } })) : null)));
      drawCircuits();
      sheet.body.append(
        h('label', { class: 'field', for: 'rt-name' }, 'Name', nameIn),
        h('p', { class: 'note small' }, 'Tap an exercise to plan its sets and warm-ups. Drag the handle to change the order.'),
        list, pickBox,
        h('button', { class: 'btn block', onclick: () => pickExercise((ex) => { items.push({ id: ex.id, open: false, sets: [] }); draw(); }) }, 'Add exercise'),
        h('button', { class: 'btn block', onclick: () => pickExercise((ex) => {
          byId[ex.id] ??= ex;
          if (!canTimeSets(ex)) toast(`${ex.name} isn't counted in reps, so it's added the usual way`);
          items.push(canTimeSets(ex) ? { id: ex.id, open: true, timer: { ...SET_TIMER }, sets: Array.from({ length: 3 }, () => ({ w: '', r: '', warmup: false })) } : { id: ex.id, open: false, sets: [] }); draw();
        }) }, icon('timer', 18), 'Add a time per set exercise'),
        circList,
        h('button', { class: 'btn block', onclick: () => circuitSheet({ pick: pickExercise, onSave: (c) => { circuits.push({ ...c, first: false }); drawCircuits(); } }) }, icon('timer', 18), 'Add a timed circuit'),
        h('button', { class: 'btn primary block', onclick: async () => {
          if (!nameIn.value.trim()) { toast('Name the routine', 'error'); return; }
          if (!items.length && !circuits.length) { toast('Add an exercise or a circuit', 'error'); return; }
          const kgOf = (v) => (v === '' || v == null ? null : fromDisplayW(String(v).replace(',', '.')));
          const plan = items.some(it => it.sets.length || it.timer) ? items.map(it => ({ ...(it.timer ? { timer: it.timer } : {}), sets: timed(it)
            ? it.sets.filter(s => parseHold(s.t) || s.w !== '').map(s => ({ duration_s: parseHold(s.t), weight_kg: kgOf(s.w), reps: null, warmup: false }))
            : it.sets.filter(s => s.w !== '' || s.r !== '' || (it.timer && !s.warmup)).map(s => ({ weight_kg: kgOf(s.w), reps: s.r === '' || (it.timer && !s.warmup) ? null : parseInt(s.r, 10), warmup: s.warmup })) })) : null;
          const blocks = circuits.map(({ first, grid, totals, timer, done, id, ...c }) => ({ ...c, at: first ? 0 : items.length }));
          await post('routines/save', { id: r?.id, name: nameIn.value, exercise_ids: items.map(it => it.id), plan, blocks });
          sheet.close(); toast('Routine saved'); onDone?.();
        } }, 'Save routine'),
        r ? h('button', { class: 'btn block danger', onclick: async () => {
          if (!(await confirmSheet('Delete routine?', `Delete ${r.name}? Past workouts aren't affected.`))) return;
          await post('routines/delete', { id: r.id }); sheet.close(); onDone?.();
        } }, 'Delete routine') : null);
    },
  });
}

// Picker filters are remembered for the session, so adding several exercises keeps them.
const pickFilter = { equip: new Set(), kind: 'all', allEquip: false };
function pickExercise(onPick) {
  openSheet({
    title: 'Add exercise',
    tall: true,
    body: async (sheet) => {
      const all = await exercises();
      const q = h('input', { type: 'search', placeholder: 'Search exercises', 'aria-label': 'Search exercises' });
      const list = h('div', { class: 'list' });
      const count = h('span', { class: 'small muted' });
      const clear = h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { pickFilter.equip.clear(); pickFilter.kind = 'all'; drawFilters(); draw(); } }, 'Clear filters');
      const filters = h('div', { class: 'stack', style: { gap: '10px' } });
      const drawFilters = () => filters.replaceChildren(
        h('div', { class: 'field' }, h('span', { class: 'chip-label' }, 'Category'),
          chipGroup([['all', 'All'], ...CATEGORIES.map(c => [c, c])], pickFilter.kind, { label: 'Category', onChange: (v) => { pickFilter.kind = v; draw(); } })),
        h('div', { class: 'field' }, h('span', { class: 'chip-label' }, 'Equipment'),
          chipGroup((pickFilter.allEquip ? EQUIPMENT_ALL : EQUIPMENT_COMMON).map(e => [e, e]), pickFilter.equip, { multi: true, label: 'Equipment', onChange: draw }),
          pickFilter.allEquip ? null : h('button', { type: 'button', class: 'btn sm ghost', style: { alignSelf: 'flex-start' }, onclick: () => { pickFilter.allEquip = true; drawFilters(); } }, `Show all ${EQUIPMENT_ALL.length}`)));
      const lastText = (e) => (!e.last ? 'Never done' : cardType(e) === 'generic' ? `Last: ${setText(e, e.last)}, ${shortDate(e.last.date).split(', ')[1]}` : isTimed(e)
        ? `Last: ${fmtHold(e.last.duration_s) || '-'}${e.last.weight_kg ? ` at +${liftDisplay(e.last.weight_kg)}` : ''}, ${shortDate(e.last.date).split(', ')[1]}`
        : `Last: ${e.last.weight_kg ? `${liftDisplay(e.last.weight_kg)} × ` : ''}${e.last.reps ?? '-'}${e.last.weight_kg ? '' : ' reps'}, ${shortDate(e.last.date).split(', ')[1]}`);
      function draw() {
        const t = q.value.trim().toLowerCase();
        const hits = all.filter(e => (!t || e.name.toLowerCase().includes(t) || (e.muscle || '').toLowerCase().includes(t))
          && (!pickFilter.equip.size || (e.equip_list?.length ? e.equip_list : [e.equipment || 'Other']).some(x => pickFilter.equip.has(x)))
          && (pickFilter.kind === 'all' || e.category === pickFilter.kind));
        const filtered = pickFilter.equip.size || pickFilter.kind !== 'all';
        count.textContent = `${hits.length} exercise${hits.length === 1 ? '' : 's'}${t ? ` match "${q.value.trim()}"` : ''}${pickFilter.equip.size ? `, ${[...pickFilter.equip].join(', ')}` : ''}${pickFilter.kind !== 'all' ? `, ${pickFilter.kind}` : ''}`;
        clear.hidden = !filtered;
        list.replaceChildren(...[...hits.map(e => h('button', { class: 'list-row', onclick: () => { sheet.close(); onPick(e); } },
          h('div', { class: 'main' }, h('span', { class: 'title' }, e.name),
            h('span', { class: 'tag-row' },
              (e.equip_list?.[0] || e.equipment) ? h('span', { class: 'tag primary' }, e.equip_list?.[0] || e.equipment) : null,
              e.muscle ? h('span', { class: 'tag' }, e.muscle) : null,
              e.category && e.category !== 'Strength' ? h('span', { class: 'tag' }, e.category) : null,
              h('span', { class: 'tiny muted' }, lastText(e)))),
          h('span', { class: 'add-ic', 'aria-hidden': 'true' }, icon('plus', 20)))),
          hits.length ? null : h('p', { class: 'note' }, 'Nothing matches. Clear the filters or create the exercise.'),
          h('button', { class: 'btn block dashed', style: { marginTop: '8px' }, onclick: () => { sheet.close(); editExercise(null, async (ex) => { await exercises(true); if (ex) onPick(ex); }); } }, 'New exercise')].filter(Boolean));
      }
      q.addEventListener('input', draw);
      drawFilters();
      sheet.body.append(h('label', { class: 'search', style: { flex: 'none' } }, icon('search'), q), filters, h('div', { class: 'card-head', style: { alignItems: 'center' } }, count, clear), list);
      draw();
      q.focus();
    },
  });
}

/* ---------- active workout ---------- */

/** Stretching routines attached to a strength routine (or a cardio activity) as a warm-up or cool-down. */
export async function attachedStretch(match, when) {
  try {
    const st = await get('stretch');
    return st.routines.find(r => r.attach.some(a => a.when === when && (match.routine ? a.type === 'routine' && a.id === +match.routine : a.type === 'cardio' && a.activity === match.activity))) || null;
  } catch { return null; }
}

/** A workout entry: what the log needs to know about the exercise, and its sets. */
function entryFor(def, sets, weighted = false) {
  return { exercise_id: def.id, name: def.name, measure: def.measure || 'reps', per_side: !!def.per_side, hold_s: def.hold_s ?? null, kind: def.kind || 'lift', weighted: !!weighted, sets,
    category: def.category || null, measures: measuresOf(def), load_type: loadOf(def), sides: def.sides || 'both', rep_lo: def.rep_lo ?? null, rep_hi: def.rep_hi ?? null, bw_share: def.bw_share ?? null };
}
const blankSet = (o = {}) => ({ weight: '', reps: '', time: '', distance: '', kcal: '', height: '', band: '', level: '', rounds: '', side: null, warmup: false, done: false, ...o });
/** n empty sets. Each-side exercises get a left and a right row for every set. */
function blankSets(def, n) {
  return isTimed(def) && def.per_side ? Array.from({ length: n }, () => [blankSet({ side: 'L' }), blankSet({ side: 'R' })]).flat() : Array.from({ length: n }, () => blankSet());
}
/** Timed exercises show a weight box when weight was used last time, and always for carries. */
const wantsWeight = (def, hist) => def.kind === 'carry' || (hist[0]?.sets || []).some(s => s.weight_kg);
/** A new entry with as many sets as last time (at least `min`), filled from history as placeholders. */
async function newEntry(def, min = 3) {
  const hist = await history(def.id);
  const work = (hist[0]?.sets || []).filter(s => !s.warmup);
  const n = Math.max(min, isTimed(def) && def.per_side ? Math.ceil(work.length / 2) : work.length);
  return entryFor(def, blankSets(def, n), isTimed(def) && wantsWeight(def, hist));
}

async function startWorkout(root, routineId, { noWarm = false, cooldown = null } = {}) {
  // A warm-up attached to this routine is offered first.
  if (routineId && !noWarm && !readActive()) {
    const warm = await attachedStretch({ routine: routineId }, 'before');
    if (warm) {
      const go = await confirmSheet(`Warm up first?`, `${warm.name}, about ${Math.max(1, Math.round(warm.est_s / 60))} min, is your warm-up for this routine.`, 'Start warm-up', 'Skip it');
      if (go) { location.hash = `#/train/stretch/run/${warm.id}?next=${encodeURIComponent(`#/train/new?routine=${routineId}&nowarm=1`)}`; return; }
    }
  }
  if (routineId && !cooldown) cooldown = (await attachedStretch({ routine: routineId }, 'after'))?.id || null;
  const existing = readActive();
  if (existing) {
    if (!(await confirmSheet('Workout in progress', `You have ${existing.name} in progress. Discard it and start a new one?`, 'Discard and start'))) {
      location.hash = '#/train/active'; return;
    }
  }
  const exs = await exercises();
  const byId = Object.fromEntries(exs.map(e => [e.id, e]));
  let name = 'Workout';
  let ids = [];
  let plan = [];
  const timers = [];
  // A training block running for this routine adjusts its planned sets for the week.
  let blockNow = null;
  if (routineId) {
    const r = (await get('routines')).routines.find(x => x.id === +routineId);
    if (r) { name = r.name; r.exercise_ids.forEach((id, i) => { if (byId[id]) { ids.push(id); plan.push(r.plan?.[i]?.sets || []); timers.push(r.plan?.[i]?.timer || null); } }); }
    try { const { active } = await get('blocks'); if (active && active.routine_ids.includes(+routineId)) blockNow = active.now; } catch {}
  }
  const { applyBlock } = blockNow ? await import('./blocks.js') : { applyBlock: (x) => x };
  const entries = await Promise.all(ids.map(async (id, i) => {
    // Planned sets come in filled; otherwise as many as last time, filled from history as placeholders.
    const def = byId[id];
    if (!plan[i]?.length) return newEntry(def);
    const kg = (s) => (s.weight_kg == null ? '' : liftDisplay(s.weight_kg));
    if (isTimed(def)) {
      const sets = plan[i].flatMap(s => { const base = { time: fmtHold(s.duration_s), weight: kg(s) }; return def.per_side ? [blankSet({ ...base, side: 'L' }), blankSet({ ...base, side: 'R' })] : [blankSet(base)]; });
      return entryFor(def, sets, plan[i].some(s => s.weight_kg) || wantsWeight(def, await history(id)));
    }
    return entryFor(def, applyBlock(plan[i].map(s => blankSet({ weight: kg(s), reps: s.reps == null ? '' : String(s.reps), warmup: !!s.warmup })), blockNow));
  }));
  entries.forEach((e, i) => { if (timers[i] && canTimeSets(e)) e.timer = { ...timers[i] }; });
  const blocks = [];
  if (routineId) {
    const r = (await get('routines')).routines.find(x => x.id === +routineId);
    const letters = (i) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
    [...(r?.blocks || [])].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).forEach((c, k) => {
      const id = letters(k);
      blocks.push({ ...c, id, items: (c.items || []).filter(it => byId[it.exercise_id]).map(it => ({ ...it, name: byId[it.exercise_id].name })) });
      entries.splice(Math.min(entries.length, c.at ?? entries.length), 0, { type: 'block', block: id, sets: [] });
    });
  }
  writeActive({ name, date: todayISO(), started_at: Date.now(), exercises: entries, blocks, cooldown_id: cooldown ? +cooldown : null });
  if (blockNow) toast(`Block week ${blockNow.week} of ${blockNow.weeks}, ${blockNow.phase}: ${blockNow.phase === 'deload' ? 'lighter sets loaded' : blockNow.weight_pct ? `weights +${blockNow.weight_pct}%` : 'base weights'}`);
  location.hash = '#/train/active';
}

let restTimer = null;
let restEnds = 0;
let restOver = false;     // the orange "Rest over" bar is showing
let restPushOff = false;  // the locked-phone push was cancelled because the app is on screen
let reschedule = null;
let holdInt = null;       // the hold timer's tick
let holdWake = null;      // keeps the screen on while a hold runs

function renderActive(root) {
  const w = readActive();
  if (!w) { location.hash = '#/train'; return; }
  const save = () => writeActive(w);
  w.blocks ??= [];
  // Workouts started before timed sets or the expanded model existed: fill in what each exercise is.
  if (w.exercises.some(ex => !ex.type && (ex.measure === undefined || ex.measures === undefined))) {
    exercises().then(all => {
      const by = Object.fromEntries(all.map(e => [e.id, e]));
      w.exercises.forEach(ex => {
        if (ex.type) return;
        const d = by[ex.exercise_id];
        if (ex.measure === undefined) Object.assign(ex, { measure: 'reps', per_side: false, hold_s: d?.hold_s ?? null, kind: d?.kind || 'lift', weighted: false });
        if (ex.measures === undefined) Object.assign(ex, { measures: measuresOf(d || ex), load_type: loadOf(d), category: d?.category || null, sides: d?.sides || 'both', rep_lo: d?.rep_lo ?? null, rep_hi: d?.rep_hi ?? null });
      });
      save(); drawCards();
    });
  }
  const restSecs = state.settings?.rest_seconds || 120;

  const minutes = () => Math.max(1, Math.round((Date.now() - w.started_at) / 60000));
  const elapsed = h('span', { class: 'eyebrow' }, `In progress, ${minutes()} min`);
  const nameBtn = h('button', { style: { background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', color: 'inherit' }, 'aria-label': `Rename workout, currently ${w.name}`, onclick: () => {
    const s = openSheet({ title: 'Rename workout', body: h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); w.name = e.target.querySelector('input').value || w.name; save(); s.close(); renderActive(root); } },
      h('input', { class: 'input', value: w.name, 'aria-label': 'Workout name' }), h('button', { class: 'btn primary block', type: 'submit' }, 'Save')) });
  } }, h('h1', null, w.name));

  const restBox = h('div', { class: 'rest', hidden: true, role: 'timer', 'aria-live': 'off' });
  // The next set to do, for the "Rest over" bar and the locked-phone notification.
  const nextUp = (skip = new Set()) => {
    for (const [xi, ex] of w.exercises.entries()) {
      let n = 0;
      for (const [si, s] of ex.sets.entries()) {
        if (!s.warmup && s.side !== 'R') n++;
        if (s.done || skip.has(`${xi}:${si}`)) continue;
        if (isTimed(ex)) {
          const t = s.time || s._phT || fmtHold(ex.hold_s), wt = ex.weighted ? (s.weight || s._phW) : '';
          return `${ex.name} set ${n}${s.side === 'L' ? ', left' : s.side === 'R' ? ', right' : ''}${t ? `, ${t}` : ''}${wt ? ` at +${wt}` : ''}`;
        }
        const wt = s.weight || s._phW, reps = s.reps || s._phR;
        return `${ex.name} ${s.warmup ? 'warm-up' : `set ${n}`}${wt ? `, ${wt}${reps ? ` × ${reps}` : ''}` : reps ? `, ${reps} reps` : ''}`;
      }
    }
    return null;
  };
  const fmtLeft = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  const pushRest = () => {
    clearTimeout(reschedule);
    restPushOff = false;
    const secs = (restEnds - Date.now()) / 1000;
    if (secs < 3) { cancelRestPush(); return; }
    const nx = nextUp();
    reschedule = setTimeout(() => scheduleRestPush(secs - 0.4, { title: 'Rest over', body: `${nx ? `${nx}. ` : ''}Tap to go back to ${w.name}.` }), 400);
  };
  const muteBtn = () => h('button', { class: 'icon-btn rest-mute', 'aria-label': w.rest_muted ? 'Sound off for this workout' : 'Sound on', 'aria-pressed': String(!w.rest_muted),
    onclick: () => { w.rest_muted = !w.rest_muted; save(); drawRest(); } }, icon(w.rest_muted ? 'muted' : 'sound', 20));
  const drawRest = () => {
    if (restOver) {
      const nx = nextUp();
      restBox.hidden = false; restBox.classList.add('over'); restBox.setAttribute('role', 'alert');
      restBox.replaceChildren(
        icon('bell', 26),
        h('span', { class: 'rest-text' }, h('span', { class: 'rest-title' }, 'Rest over'), nx ? h('span', { class: 'small' }, `Next: ${nx}`) : null),
        h('button', { class: 'btn sm outline-light', onclick: () => { restOver = false; unlockAudio(); restEnds = Date.now() + 30000; startTicking(); pushRest(); } }, '+30 s'),
        h('button', { class: 'btn sm light', onclick: () => { restOver = false; drawRest(); } }, 'OK'));
      return;
    }
    restBox.classList.remove('over'); restBox.setAttribute('role', 'timer');
    const left = Math.round((restEnds - Date.now()) / 1000);
    if (left <= 0) {
      restBox.hidden = true; clearInterval(restTimer); restTimer = null;
      if (restEnds) {
        const late = Date.now() - restEnds;
        restEnds = 0; restOver = true;
        // Only ring if we're on time: coming back to the app long after, the push already did it.
        if (late < 4000) ring(w.rest_muted);
        drawRest();
      }
      return;
    }
    // On screen near the end: the tone will play here, so the push isn't needed.
    if (left <= 2 && !restPushOff && document.visibilityState === 'visible') { restPushOff = true; cancelRestPush(); }
    restBox.hidden = false;
    restBox.replaceChildren(
      h('span', { style: { display: 'flex', flexDirection: 'column' } }, h('span', { class: 'small', style: { color: 'var(--on-deep-muted)' } }, 'Rest'),
        h('span', { class: 'num', style: { fontSize: '30px' } }, fmtLeft(left))),
      h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
        muteBtn(),
        h('button', { class: 'btn sm', onclick: () => { restEnds -= 15000; drawRest(); if (restEnds > Date.now()) pushRest(); } }, '-15 s'),
        h('button', { class: 'btn sm', onclick: () => { restEnds += 15000; drawRest(); pushRest(); } }, '+15 s'),
        h('button', { class: 'btn sm light', onclick: () => { restEnds = 0; restOver = false; clearTimeout(reschedule); cancelRestPush(); drawRest(); } }, 'Skip')));
  };
  const startTicking = () => { clearInterval(restTimer); restTimer = setInterval(drawRest, 1000); drawRest(); };
  const startRest = (secs = restSecs) => { unlockAudio(); restOver = false; restEnds = Date.now() + secs * 1000; startTicking(); pushRest(); };
  const stopRest = () => { if (restEnds) { clearTimeout(reschedule); cancelRestPush(); } restEnds = 0; restOver = false; clearInterval(restTimer); restTimer = null; };
  if (restEnds > Date.now() || restOver) startTicking();
  else if (restEnds) { restEnds = 0; } // ended while you were on another screen
  // Back from another app or the lock screen: catch up at once instead of on the next tick.
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    if (restEnds || restOver) drawRest();
    if (w.hold) { holdWake = null; keepAwake(true); tickHold(); }
  };
  document.addEventListener('visibilitychange', onVisible);

  let effOpen = null; // which set's effort picker is open, as 'exercise:set'
  const cards = h('div', { class: 'stack' });
  // Letters for what's on screen: A, B, C, with A1 and A2 inside a superset or circuit.
  const blockOf = (id) => w.blocks.find(b => b.id === id) || null;
  const labelsFor = () => {
    const out = []; let letter = -1, prevBlock = null, k = 0;
    w.exercises.forEach((ex, i) => {
      const b = ex.type === 'block' ? null : ex.block && ['superset', 'circuit'].includes(blockOf(ex.block)?.format) ? ex.block : null;
      if (b && b === prevBlock) { k++; } else { letter++; k = 1; }
      prevBlock = b;
      out[i] = String.fromCharCode(65 + (letter % 26)) + (b ? k : '');
    });
    return out;
  };
  const cardFor = (ex, xi, label) => {
    if (ex.type === 'block') return timedBlockCard(ex, xi, label);
    const c = cardType(ex) === 'timed' || (isTimed(ex) && cardType(ex) !== 'generic') ? timedCard(ex, xi) : cardType(ex) === 'generic' ? genericCard(ex, xi) : exerciseCard(ex, xi);
    const h2 = c.querySelector('h2');
    if (h2 && label) h2.textContent = `${label} · ${ex.name}`;
    if (ex.timer) c.querySelector('.card-head').after(setTimerRow(ex, xi));
    return c;
  };
  /* ----- time per set: as many reps as you can before the timer ends ----- */
  const setTimerRow = (ex, xi) => {
    const left = ex.sets.some(s => !s.warmup && !s.done);
    return h('div', { class: 'set-timer' },
      h('button', { class: 'circ-gear', 'aria-label': `${setTimerText(ex.timer)}. Change`, onclick: () => setTimerSheet(ex) }, h('span', null, setTimerText(ex.timer)),
        h('span', { class: 'small', style: { color: 'var(--primary)', fontWeight: 600 } }, 'Change')),
      left ? h('button', { class: 'btn kcal block', onclick: () => runSets(ex) }, icon('timer', 18), ex.run ? 'Back to the timer' : ex.sets.some(s => !s.warmup && s.done) ? 'Time the sets left' : 'Start the timer') : null);
  };
  const setTimerSheet = (ex) => {
    const t = { ...(ex.timer || SET_TIMER) };
    const sh = openSheet({ title: 'Time per set', body: h('div', { class: 'stack' },
      h('p', { class: 'note small' }, 'The timer runs each set: as many reps as you can, log them during the rest, then the next set.'),
      setTimerFields(t),
      h('button', { class: 'btn primary block', onclick: () => { ex.timer = t; ex.run = null; save(); sh.close(); drawCards(); } }, 'Use for this workout'),
      ex.timer ? h('button', { class: 'btn block', onclick: () => { ex.timer = null; ex.run = null; save(); sh.close(); drawCards(); } }, 'Turn off') : null) });
  };
  /** Runs the working sets that aren't done yet. Logging a set's reps marks it done, with last time's weight if none was entered. */
  const runSets = (ex) => {
    const sis = ex.run?.sis || ex.sets.map((s, i) => (!s.warmup && !s.done ? i : -1)).filter(i => i >= 0);
    if (!sis.length) return;
    const timerState = ex.run?.t || null;
    const work = ex.sets.map((s, i) => (s.warmup ? -1 : i)).filter(i => i >= 0);
    const at = (round) => ex.sets[sis[round - 1]];
    const nth = (round) => work.indexOf(sis[round - 1]) + 1;
    const load = (s) => {
      if (!s) return '';
      const band = s.band || s._ph?.band, level = s.level || s._ph?.level, kg = s.weight || s._phW || s._ph?.weight;
      return band || (level ? `Level ${level}` : kg ? `${kg} ${wUnit()}` : '');
    };
    stopRest(); drawRest();
    openRoundTimer({ title: ex.name, subtitle: setTimerText(ex.timer), kind: 'stations', single: true,
      phases: stationPhases({ rounds: sis.length, works: [ex.timer.work_s], rest: ex.timer.rest_s || 0 }), saved: timerState,
      onChange: (t) => { ex.run = t ? { t, sis } : null; save(); },
      moves: (round) => [{ name: ex.name, detail: load(at(round)) }],
      logMove: (round) => {
        const s = at(round);
        if (!s) return null;
        const hint = s._phR ?? s._ph?.reps;
        return countField({ it: { name: ex.name, unit: 'reps' }, where: `set ${nth(round)}`, value: s.reps, hint: hint == null || hint === '' ? null : +hint, onPut: (v) => {
          s.reps = v; s.done = parseInt(v, 10) > 0;
          if (s.done) {
            if (!s.weight && s._phW) s.weight = s._phW;
            for (const k of ['weight', 'band', 'level']) if (!s[k] && s._ph?.[k]) s[k] = s._ph[k];
          }
          save();
        } });
      },
      onFinish: async ({ early }) => {
        ex.run = null; save(); drawCards();
        const logged = sis.map(i => ex.sets[i]).filter(s => s?.done);
        if (logged.length && !early) startRest();
        if (cardType(ex) === 'reps') for (const s of logged) await checkRecord(w, ex, s, save);
      } });
  };
  const drawCards = () => {
    holdUI.inline = null;
    const labels = labelsFor();
    const out = [];
    for (let xi = 0; xi < w.exercises.length; xi++) {
      const ex = w.exercises[xi];
      const b = !ex.type && ex.block ? blockOf(ex.block) : null;
      if (b && ['superset', 'circuit'].includes(b.format)) {
        const group = [];
        while (xi < w.exercises.length && w.exercises[xi].block === b.id && !w.exercises[xi].type) { group.push(xi); xi++; }
        xi--;
        out.push(groupCard(b, group, labels));
      } else out.push(cardFor(ex, xi, labels[xi]));
    }
    cards.replaceChildren(...out);
    paintHold();
  };
  /** A superset or circuit: its exercises inside one frame, with the round you're on. */
  const groupCard = (b, idxs, labels) => {
    const exs = idxs.map(i => w.exercises[i]);
    const rounds = Math.max(...exs.map(e => e.sets.filter(s => !s.warmup).length));
    const doneRounds = Math.min(...exs.map(e => e.sets.filter(s => !s.warmup && s.done).length));
    const last = labels[idxs[idxs.length - 1]];
    return h('section', { class: 'block-frame', 'aria-label': `${b.format === 'superset' ? 'Superset' : 'Circuit'} ${labels[idxs[0]][0]}` },
      h('div', { class: 'block-head' },
        h('span', { class: 'block-title' }, `${b.format === 'superset' ? 'Superset' : 'Circuit'} ${labels[idxs[0]][0]} · round ${Math.min(rounds, doneRounds + 1)} of ${rounds}`),
        h('span', { class: 'small muted' }, b.rest_s ? `rest ${fmtHold(b.rest_s)} after ${last}` : `no rest between`)),
      ...idxs.map(i => cardFor(w.exercises[i], i, labels[i])));
  };
  /** After a set: no rest between exercises of a superset or circuit, the block's rest after the last one. */
  const afterSetDone = (ex) => {
    const b = ex.block ? blockOf(ex.block) : null;
    if (b && ['superset', 'circuit'].includes(b.format)) {
      const members = w.exercises.filter(e => e.block === b.id && !e.type);
      if (members[members.length - 1] !== ex) return;
      if (b.rest_s) { startRest(b.rest_s); return; }
      return;
    }
    startRest();
  };

  /* ----- timed sets and the hold timer ----- */
  const holdUI = { inline: null, full: null };
  const dropHold = () => { if (!w.hold) return; w.hold = null; clearInterval(holdInt); holdInt = null; clearTimeout(reschedule); cancelRestPush(); keepAwake(false); holdUI.full?.root.remove(); holdUI.full = null; };
  const setLabels = (ex) => { let n = 0; return ex.sets.map(s => (s.warmup ? 'W' : `${s.side === 'R' && n ? n : ++n}${s.side || ''}`)); };
  const rowOf = (hh, side) => (hh.sides && side === 'R' ? hh.si + 1 : hh.si);
  const holdTarget = (ex, s) => parseHold(s.time) || parseHold(s._phT) || ex.hold_s || null;
  const keepAwake = async (on) => {
    try { if (on && !holdWake) holdWake = await navigator.wakeLock?.request('screen'); else if (!on && holdWake) { const l = holdWake; holdWake = null; await l.release(); } } catch { holdWake = null; }
  };
  const beep = () => { const a = alarmSettings(); if (a.sound && !w.rest_muted) playTone('beeps', a.volume); if (a.vibrate) navigator.vibrate?.(120); };
  // The locked-phone notification for the moment the target is reached.
  const holdPush = () => {
    const hh = w.hold;
    clearTimeout(reschedule);
    if (!hh || hh.pauseAt || !hh.target) return;
    const st = holdNow(hh, Date.now());
    if (st.phase === 'hold' && st.over) return;
    const secs = st.phase === 'hold' ? st.left : st.left + hh.target;
    if (secs < 3) return;
    const ex = w.exercises[hh.xi];
    hh.pushOff = false;
    reschedule = setTimeout(() => scheduleRestPush(secs - 0.4, { title: `${fmtHold(hh.target)} hold done`,
      body: hh.sides && hh.side === 'L' ? `${ex.name}: switch to the right side.` : `${ex.name}. Tap to go back to ${w.name}.` }), 400);
  };
  const endHold = (logged) => {
    w.hold = null; save();
    clearInterval(holdInt); holdInt = null; keepAwake(false); closeFull();
    clearTimeout(reschedule); cancelRestPush();
    drawCards();
    if (logged) startRest();
  };
  const handleHold = (ev) => {
    const hh = w.hold;
    if (!hh) return;
    const ex = w.exercises[hh.xi];
    let redraw = false;
    for (const e of ev) {
      if (e.type === 'go') beep();
      else if (e.type === 'target') ring(w.rest_muted);
      else if (e.type === 'log') {
        const s = ex?.sets[rowOf(hh, e.side)];
        if (s) { s.time = fmtHold(e.sec); s.done = true; if (ex.weighted && !s.weight && s._phW) s.weight = s._phW; }
        redraw = true;
        if (hh.sides && e.side === 'L') holdPush();
      } else if (e.type === 'done' || e.type === 'cancel') { endHold(e.type === 'done'); return; }
    }
    save();
    if (redraw) drawCards();
  };
  const tickHold = () => {
    const hh = w.hold;
    if (!hh) { clearInterval(holdInt); holdInt = null; return; }
    const now = Date.now();
    const ev = advanceHold(hh, now);
    if (ev.length) { handleHold(ev); if (!w.hold) return; }
    // On screen near the target: the tone plays here, so the notification isn't needed.
    const st = holdNow(hh, now);
    if (!hh.pushOff && hh.target && document.visibilityState === 'visible' && st.phase === 'hold' && st.left != null && st.left <= 2) { hh.pushOff = true; clearTimeout(reschedule); cancelRestPush(); }
    paintHold(now);
  };
  const runHold = () => { clearInterval(holdInt); holdInt = setInterval(tickHold, 250); keepAwake(true); tickHold(); };
  const startHold = (xi, si) => {
    if (w.hold) { w.hold = null; clearInterval(holdInt); holdInt = null; }
    const ex = w.exercises[xi], s = ex.sets[si];
    const sides = !!(ex.per_side && s.side === 'L' && ex.sets[si + 1]?.side === 'R');
    unlockAudio(); stopRest(); drawRest();
    w.hold = { xi, si, full: holdUI.full != null, ...newHold({ now: Date.now(), target: holdTarget(ex, s), sides, side: s.side || null }) };
    save(); drawCards(); runHold(); holdPush();
  };
  const holdPauseToggle = () => {
    const hh = w.hold; if (!hh) return;
    const now = Date.now();
    if (hh.pauseAt) { resumeHold(hh, now); holdPush(); } else { pauseHold(hh, now); clearTimeout(reschedule); cancelRestPush(); }
    save(); drawCards();
  };
  const holdExtend = () => { const hh = w.hold; if (!hh) return; extendHold(hh, Date.now()); save(); holdPush(); paintHold(); };
  /** Start now during the count-in or switch; otherwise stop and log this side. */
  const holdMain = () => {
    const hh = w.hold; if (!hh) return;
    const now = Date.now();
    if (holdNow(hh, now).phase !== 'hold') { skipLead(hh, now); save(); holdPush(); tickHold(); return; }
    handleHold(stopHold(hh, now));
    if (w.hold) { save(); drawCards(); holdPush(); }
  };
  const holdStop = () => { const hh = w.hold; if (!hh) return; handleHold(stopHold(hh, Date.now())); if (w.hold) { save(); drawCards(); holdPush(); } };

  const holdPanel = () => {
    const num = h('span', { class: 'hold-num' }), sub = h('span', { class: 'hold-sub' }), title = h('span', { class: 'hold-title' });
    const fill = h('span', { class: 'hold-fill' });
    const pause = h('button', { class: 'btn sm outline-light', onclick: holdPauseToggle });
    const main = h('button', { class: 'btn sm light', onclick: holdMain });
    const root = h('div', { class: 'hold-box', role: 'timer', 'aria-live': 'off' },
      h('div', { class: 'hold-top' }, title, h('span', { class: 'hold-icons' },
        h('button', { class: 'icon-btn hold-ic', 'aria-label': 'Full screen timer', onclick: openFull }, icon('expand', 18)),
        h('button', { class: 'icon-btn hold-ic', 'aria-label': 'Cancel the timer', onclick: () => endHold(false) }, icon('close', 18)))),
      h('div', { class: 'hold-read' }, num, sub),
      h('div', { class: 'hold-bar', 'aria-hidden': 'true' }, fill),
      h('div', { class: 'hold-ctl' }, pause, h('button', { class: 'btn sm outline-light', onclick: holdExtend }, '+15 s'), main));
    return { root, num, sub, title, pause, main, setFrac: (f) => { fill.style.width = `${(Math.max(0, Math.min(1, f)) * 100).toFixed(1)}%`; } };
  };
  const C = 2 * Math.PI * 110;
  const buildFull = () => {
    closeFull();
    const hh = w.hold; if (!hh) return;
    const ex = w.exercises[hh.xi];
    const svg = svgRing(C, 0, false), arc = svg.lastChild;
    const num = h('b'), sub = h('span'), title = h('span', { style: { fontWeight: 600 } }), pill = h('span', { class: 'run-side' }), nextB = h('b');
    const statT = h('b'), statL = h('b'), statB = h('b');
    const muteB = h('button', { class: 'icon-btn run-mute', onclick: () => { w.rest_muted = !w.rest_muted; save(); paintHold(); } });
    const pause = h('button', { class: 'btn outline-light', onclick: holdPauseToggle });
    const main = h('button', { class: 'btn light', onclick: holdMain });
    const root = h('div', { class: 'stretch-run hold-run', role: 'dialog', 'aria-label': `${ex.name} hold timer` },
      h('div', { class: 'run-top' },
        h('button', { class: 'icon-btn run-mute', 'aria-label': 'Back to the workout', onclick: () => { closeFull(); } }, icon('shrink', 20)),
        h('span', { class: 'run-title' }, h('span', { class: 'tiny' }, w.name), title), muteB),
      h('div', { class: 'run-name' }, h('h1', null, ex.name), pill),
      h('div', { class: 'run-ring' }, svg, h('span', { class: 'run-num' }, num, sub)),
      h('div', { class: 'hold-stats' },
        h('span', null, statT, h('span', null, 'target')), h('span', null, statL, h('span', null, 'last time')), h('span', null, statB, h('span', null, 'best hold'))),
      h('div', { class: 'run-next' }, h('span', { class: 'tiny' }, 'Up next'), nextB),
      h('div', { class: 'run-ctl' }, pause, h('button', { class: 'btn outline-light', onclick: holdExtend }, '+15 s'), main));
    document.body.append(root);
    history(ex.exercise_id).then(hist => { const b = Math.max(0, ...hist.flatMap(x => x.sets.map(s => s.duration_s || 0))); statB.textContent = b ? fmtHold(b) : '-'; });
    holdUI.full = { root, num, sub, title, pause, main, pill, nextB, statT, statL, muteB, full: true, setFrac: (f) => arc.setAttribute('stroke-dashoffset', (C * (1 - Math.max(0, Math.min(1, f)))).toFixed(1)), arc };
    hh.full = true; save();
    paintHold();
  };
  const openFull = () => { if (w.hold) buildFull(); };
  const closeFull = () => { holdUI.full?.root.remove(); holdUI.full = null; if (w.hold && w.hold.full) { w.hold.full = false; save(); } };

  /** Writes the timer's state into the inline panel and the full-screen view. */
  const paintHold = (now = Date.now()) => {
    const hh = w.hold;
    if (!hh) return;
    const ex = w.exercises[hh.xi];
    if (!ex) return;
    const st = holdNow(hh, now);
    const labels = setLabels(ex);
    const s = ex.sets[rowOf(hh, hh.side)];
    const sideName = hh.side === 'L' ? 'left side' : hh.side === 'R' ? 'right side' : '';
    let num, sub, frac, over = false;
    if (st.phase !== 'hold') {
      num = String(Math.max(1, Math.ceil(st.left)));
      sub = st.phase === 'switch' ? 'Switch to the right side' : 'Get into position';
      frac = hh.lead ? 1 - st.left / hh.lead : 1;
    } else if (hh.target && !st.over) {
      num = fmtHold(Math.ceil(st.left)); sub = `left of ${fmtHold(hh.target)}`; frac = st.held / hh.target;
    } else if (hh.target) {
      num = fmtHold(Math.floor(st.held)); sub = `+${fmtHold(Math.floor(st.held - hh.target))} past ${fmtHold(hh.target)}`; frac = 1; over = true;
    } else { num = fmtHold(Math.floor(st.held)); sub = 'held so far'; frac = 0; }
    if (hh.pauseAt) sub = `Paused. ${sub}`;
    const stopLabel = st.phase !== 'hold' ? 'Start now' : hh.sides && hh.side === 'L' ? 'Log, switch sides' : 'Stop and log';
    for (const ui of [holdUI.inline, holdUI.full]) {
      if (!ui) continue;
      ui.num.textContent = num; ui.sub.textContent = sub; ui.setFrac(frac);
      ui.root.classList.toggle('over', over);
      ui.root.classList.toggle('lead', st.phase !== 'hold');
      ui.pause.textContent = hh.pauseAt ? 'Resume' : 'Pause';
      ui.main.textContent = ui.full && st.phase === 'hold' && !(hh.sides && hh.side === 'L') ? `Stop and log ${fmtHold(Math.floor(st.held))}` : stopLabel;
      const setNo = (labels[rowOf(hh, hh.side)] || '').replace(/[LR]$/, '');
      ui.title.textContent = `Set ${setNo} hold${sideName && !ui.full ? `, ${sideName}` : ''}`;
      ui.root.setAttribute('aria-label', `${ex.name} set ${labels[hh.si]} hold, ${num} ${sub}`);
    }
    const f = holdUI.full;
    if (f) {
      f.arc.setAttribute('stroke', st.phase !== 'hold' ? '#B8C6DC' : '#FF914D');
      const pill = st.phase === 'countin' ? 'Get ready' : st.phase === 'switch' ? 'Switch sides' : over ? 'Target reached, keep going' : sideName ? sideName[0].toUpperCase() + sideName.slice(1) : '';
      f.pill.textContent = pill; f.pill.hidden = !pill;
      f.statT.textContent = hh.target ? fmtHold(hh.target) : '-';
      f.statL.textContent = s?._phT || '-';
      const skip = new Set([`${hh.xi}:${hh.si}`, `${hh.xi}:${rowOf(hh, 'R')}`]);
      const nx = nextUp(skip);
      f.nextB.textContent = hh.sides && hh.side === 'L' ? `Right side, after a ${5} s switch` : `Rest ${fmtHold(restSecs)}${nx ? `, then ${nx}` : ''}`;
      f.muteB.replaceChildren(icon(w.rest_muted ? 'muted' : 'sound', 20));
      f.muteB.setAttribute('aria-label', w.rest_muted ? 'Sound off' : 'Sound on'); f.muteB.setAttribute('aria-pressed', String(!w.rest_muted));
    }
  };

  const timedCard = (ex, xi) => {
    const card = h('section', { class: 'card', 'aria-label': ex.name, style: { gap: '6px' } });
    const best = h('span', { class: 'small muted' });
    const labels = setLabels(ex);
    const lastCells = [];
    history(ex.exercise_id).then(hist => {
      const b = Math.max(0, ...hist.flatMap(x => x.sets.filter(s => !s.warmup).map(s => s.duration_s || 0)));
      if (b) best.textContent = `Best hold ${fmtHold(b)}`;
      const lastWork = (hist[0]?.sets || []).filter(s => !s.warmup);
      let ki = 0;
      const rowsEls = card.querySelectorAll('.set-row');
      ex.sets.forEach((s, i) => {
        const src = s.warmup ? null : lastWork[ki++];
        if (lastCells[i]) lastCells[i].textContent = src ? `${fmtHold(src.duration_s) || '-'}${src.weight_kg && !ex.weighted ? ` +${liftDisplay(src.weight_kg)}` : ''}` : '-';
        if (src && !s.done) {
          s._phT = fmtHold(src.duration_s); s._phW = liftDisplay(src.weight_kg);
          const r = rowsEls[i];
          if (r) { if (s._phT) r.querySelector('.t-in').placeholder = s._phT; const wi = r.querySelector('.w-in'); if (wi && s._phW) wi.placeholder = s._phW; }
        }
      });
      paintHold();
    });
    const hh = w.hold && w.hold.xi === xi ? w.hold : null;
    const rows = ex.sets.flatMap((s, si) => {
      const label = labels[si];
      const lastCell = h('span', { class: 'small muted' }, '-');
      lastCells[si] = lastCell;
      const tIn = h('input', { class: 't-in', inputmode: 'numeric', value: s.time, placeholder: s._phT || fmtHold(ex.hold_s) || '', 'aria-label': `Set ${label} time` });
      tIn.addEventListener('input', () => { s.time = tIn.value; save(); });
      tIn.addEventListener('blur', () => { const v = parseHold(tIn.value); if (v) { s.time = fmtHold(v); tIn.value = s.time; save(); } });
      const wIn = ex.weighted ? h('input', { class: 'w-in', inputmode: 'decimal', value: s.weight, placeholder: s._phW || '', 'aria-label': `Set ${label} added weight in ${wUnit()}` }) : null;
      wIn?.addEventListener('input', () => { s.weight = wIn.value; save(); });
      const key = `${xi}:${si}`;
      const effBtn = s.warmup ? h('span', { class: 'eff-none', 'aria-hidden': 'true' }, '')
        : h('button', { class: 'eff-btn' + (s.rpe ? ' set' : ''), 'aria-expanded': String(effOpen === key), 'aria-label': s.rpe ? `Set ${label} effort ${s.rpe}, change` : `Set ${label} effort`,
          onclick: () => { effOpen = effOpen === key ? null : key; drawCards(); } }, s.rpe ? String(s.rpe) : '–');
      const effRow = effOpen === key && !s.warmup ? h('div', { class: 'eff-pick', role: 'group', 'aria-label': `Set ${label} effort` },
        h('span', { class: 'small', style: { fontWeight: 600 } }, `Set ${label} effort`),
        h('div', { class: 'eff-scale' }, Array.from({ length: 10 }, (_, k) => k + 1).map(v => h('button', { 'aria-pressed': String(s.rpe === v),
          onclick: () => { s.rpe = s.rpe === v ? null : v; save(); effOpen = null; drawCards(); } }, String(v)))),
        h('div', { class: 'eff-anchors tiny muted' }, h('span', null, '1 easy'), h('span', null, '8 nearly done'), h('span', null, '10 nothing left'))) : null;
      const running = !!hh && rowOf(hh, hh.side) === si;
      const timerBtn = h('button', { class: 'timer-btn' + (running ? ' on' : ''),
        'aria-label': running ? (hh.pauseAt ? `Resume set ${label} timer` : `Pause set ${label} timer`) : `Start set ${label} timer`,
        onclick: () => (running ? holdPauseToggle() : startHold(xi, si)) }, icon(running && !hh.pauseAt ? 'pause' : 'play', 18));
      const doneBtn = h('button', { class: 'done-btn', 'aria-pressed': String(!!s.done), 'aria-label': s.done ? `Set ${label} done` : `Mark set ${label} done`, onclick: () => {
        if (running) { holdStop(); return; }
        if (!s.done) {
          if (!parseHold(s.time)) s.time = s._phT || fmtHold(ex.hold_s) || s.time;
          if (!parseHold(s.time)) { toast('Enter a time first', 'error'); return; }
          if (ex.weighted && !s.weight && s._phW) s.weight = s._phW;
        }
        s.done = !s.done; save(); drawCards();
        if (s.done) afterSetDone(ex);
      } }, icon('check'));
      const out = [h('div', { class: `set-grid tx${ex.weighted ? ' wt' : ''} set-row${s.done ? ' done' : ''}${running ? ' timing' : ''}` },
        h('button', { class: 'set-n', 'aria-label': `Set ${label} options`, onclick: () => setMenu(ex, si) }, label),
        lastCell, wIn, tIn, effBtn, timerBtn, doneBtn), effRow];
      if (hh && rowOf(hh, 'R') === si) { holdUI.inline = holdPanel(); out.push(holdUI.inline.root); }
      return out.filter(Boolean);
    });
    card.append(...[
      h('div', { class: 'card-head', style: { alignItems: 'center' } },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } }, h('h2', { style: { font: '600 18px var(--body)' } }, ex.name), best),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } },
          h('button', { class: 'btn sm wt-toggle', 'aria-pressed': String(!!ex.weighted), onclick: () => { ex.weighted = !ex.weighted; save(); drawCards(); } },
            ex.weighted ? 'No weight' : [icon('plus', 14), 'Add weight']),
          h('button', { class: 'icon-btn', 'aria-label': `Options for ${ex.name}`, onclick: () => exerciseMenu(xi) }, icon('more')))),
      h('div', { class: `set-grid tx${ex.weighted ? ' wt' : ''} head` }, h('span', { style: { textAlign: 'center' } }, 'Set'), h('span', null, 'Last time'),
        ex.weighted ? h('span', null, `+${wUnit()}`) : null, h('span', null, 'Time'), h('span', { style: { textAlign: 'center' } }, 'Effort'),
        h('span', { style: { textAlign: 'center' } }, 'Timer'), h('span', { style: { textAlign: 'center' } }, 'Done')),
      ...rows,
      ex.per_side ? h('span', { class: 'tiny muted', style: { padding: '2px 4px' } }, 'The timer runs left, gives a 5 s switch, then runs right.') : null,
      h('button', { class: 'btn sm dashed', style: { marginTop: '6px', borderStyle: 'dashed' }, onclick: () => {
        const prev = ex.sets[ex.sets.length - 1];
        const base = { time: prev?.time || '', weight: prev?.weight || '' };
        ex.sets.push(...(ex.per_side ? [blankSet({ ...base, side: 'L' }), blankSet({ ...base, side: 'R' })] : [blankSet(base)]));
        save(); drawCards();
      } }, 'Add set')].filter(Boolean));
    return card;
  };

  const exerciseCard = (ex, xi) => {
    const card = h('section', { class: 'card', 'aria-label': ex.name, style: { gap: '6px' } });
    const best = h('span', { class: 'small muted' });
    const lastCells = [];
    history(ex.exercise_id).then(hist => {
      const all = hist.flatMap(x => x.sets.filter(s => !s.warmup).map(s => e1rm(s.weight_kg, s.reps))).filter(Boolean);
      if (all.length) best.textContent = `Best e1RM ${liftDisplay(Math.max(...all))} ${wUnit()}`;
      const last = (hist[0]?.sets || []);
      const lastWarm = last.filter(s => s.warmup), lastWork = last.filter(s => !s.warmup);
      let wi = 0, ki = 0;
      ex.sets.forEach((s, i) => {
        const src = s.warmup ? lastWarm[wi++] : lastWork[ki++];
        if (lastCells[i]) lastCells[i].textContent = src ? `${liftDisplay(src.weight_kg) || 'BW'} x ${src.reps ?? '-'}` : '-';
        if (src && !s.weight && !s.done) { s._phW = liftDisplay(src.weight_kg); s._phR = src.reps; const r = card.querySelectorAll('.set-row')[i]; if (r) { r.querySelector('.w-in').placeholder = s._phW; r.querySelector('.r-in').placeholder = s._phR ?? ''; } }
      });
    });
    let wNum = 0;
    const rows = ex.sets.flatMap((s, si) => {
      const label = s.warmup ? 'W' : String(++wNum);
      const lastCell = h('span', { class: 'small muted' }, '-');
      lastCells[si] = lastCell;
      const wIn = h('input', { class: 'w-in', inputmode: 'decimal', value: s.weight, placeholder: s._phW || '', 'aria-label': `Set ${label} weight in ${wUnit()}` });
      const rIn = h('input', { class: 'r-in', inputmode: 'numeric', value: s.reps, placeholder: s._phR ?? '', 'aria-label': `Set ${label} reps` });
      wIn.addEventListener('input', () => { s.weight = wIn.value; save(); });
      rIn.addEventListener('input', () => { s.reps = rIn.value; save(); });
      const key = `${xi}:${si}`;
      const effBtn = s.warmup ? h('span', { class: 'eff-none', 'aria-hidden': 'true' }, '')
        : h('button', { class: 'eff-btn' + (s.rpe ? ' set' : ''), 'aria-expanded': String(effOpen === key), 'aria-label': s.rpe ? `Set ${label} effort ${s.rpe}, change` : `Set ${label} effort`,
          onclick: () => { effOpen = effOpen === key ? null : key; drawCards(); } }, s.rpe ? String(s.rpe) : '–');
      const effRow = effOpen === key && !s.warmup ? h('div', { class: 'eff-pick', role: 'group', 'aria-label': `Set ${label} effort` },
        h('span', { class: 'small', style: { fontWeight: 600 } }, `Set ${label} effort`),
        h('div', { class: 'eff-scale' }, Array.from({ length: 10 }, (_, k) => k + 1).map(v => h('button', { 'aria-pressed': String(s.rpe === v),
          onclick: () => { s.rpe = s.rpe === v ? null : v; save(); effOpen = null; drawCards(); } }, String(v)))),
        h('div', { class: 'eff-anchors tiny muted' }, h('span', null, '1 easy'), h('span', null, '8 two reps left'), h('span', null, '10 nothing left'))) : null;
      return [h('div', { class: 'set-grid fx set-row' + (s.done ? ' done' : '') },
        h('button', { class: 'set-n', 'aria-label': `Set ${label} options`, onclick: () => setMenu(ex, si) }, label),
        lastCell, wIn, rIn, effBtn,
        h('button', { class: 'done-btn', 'aria-pressed': String(!!s.done), 'aria-label': s.done ? `Set ${label} done` : `Mark set ${label} done`, onclick: () => {
          if (!s.done) {
            if (!s.weight && s._phW) s.weight = s._phW;
            if (!s.reps && s._phR != null) s.reps = String(s._phR);
            if (!s.reps) { toast('Enter reps first', 'error'); return; }
          }
          s.done = !s.done; save(); drawCards();
          if (s.done) { afterSetDone(ex); checkRecord(w, ex, s, save); }
        } }, icon('check'))), effRow].filter(Boolean);
    });
    card.append(
      h('div', { class: 'card-head' },
        h('h2', { style: { font: '600 18px var(--body)' } }, ex.name),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, best,
          h('button', { class: 'icon-btn', 'aria-label': `Options for ${ex.name}`, onclick: () => exerciseMenu(xi) }, icon('more')))),
      h('div', { class: 'set-grid fx head' }, h('span', { style: { textAlign: 'center' } }, 'Set'), h('span', null, 'Last time'), h('span', null, wUnit()), h('span', null, 'Reps'), h('span', { style: { textAlign: 'center' } }, 'Effort'), h('span', { style: { textAlign: 'center' } }, 'Done')),
      ...rows,
      h('button', { class: 'btn sm dashed', style: { marginTop: '6px', borderStyle: 'dashed' }, onclick: () => {
        const prev = ex.sets[ex.sets.length - 1];
        ex.sets.push({ weight: prev?.weight || '', reps: '', warmup: false, done: false }); save(); drawCards();
      } }, 'Add set'));
    return card;
  };

  /** Any other exercise: its load (weight, added, assistance, band or level) and one or two measures. */
  const genericCard = (ex, xi) => {
    const card = h('section', { class: 'card', 'aria-label': ex.name, style: { gap: '6px' } });
    const best = h('span', { class: 'small muted' });
    const lc = loadColumn(ex);
    const ms = measuresOf(ex).map(measureColumn);
    const cols = ['30px', 'minmax(0, 1fr)', ...(lc ? ['minmax(0, 0.9fr)'] : []), ...ms.map(() => 'minmax(0, 0.8fr)'), '44px', '44px'].join(' ');
    const sub = [ex.category, LOAD_NAME[loadOf(ex)]?.toLowerCase(), ex.category === 'Plyometric' ? null : null].filter(Boolean).join(' · ');
    const contacts = ex.category === 'Plyometric' ? ex.sets.filter(s => s.done && !s.warmup).reduce((a, s) => a + (+s.reps || +s._ph?.reps || 0), 0) : null;
    const lastCells = [];
    history(ex.exercise_id).then(hist => {
      const lastWork = (hist[0]?.sets || []).filter(s => !s.warmup);
      let ki = 0;
      const rowsEls = card.querySelectorAll('.set-row');
      ex.sets.forEach((s, i) => {
        const src = s.warmup ? null : lastWork[ki++];
        if (lastCells[i]) lastCells[i].textContent = src ? setText(ex, src) : '-';
        if (src && !s.done) {
          s._ph = setToRow(src);
          rowsEls[i]?.querySelectorAll('input[data-k]').forEach(inp => { const v = s._ph[inp.dataset.k]; if (v) inp.placeholder = v; });
          const bb = rowsEls[i]?.querySelector('.band-btn'); if (bb && !s.band && s._ph.band) bb.textContent = s._ph.band;
        }
      });
    });
    let n = 0;
    const rows = ex.sets.flatMap((s, si) => {
      const label = s.warmup ? 'W' : String(++n);
      const lastCell = h('span', { class: 'small muted' }, '-');
      lastCells[si] = lastCell;
      const input = ([k, , mode, aria]) => {
        const inp = h('input', { inputmode: mode, value: s[k] || '', placeholder: s._ph?.[k] || '', 'data-k': k, 'aria-label': `Set ${label} ${aria}` });
        inp.addEventListener('input', () => { s[k] = inp.value; save(); });
        if (k === 'time') inp.addEventListener('blur', () => { const v = parseHold(inp.value); if (v) { s.time = fmtHold(v); inp.value = s.time; save(); } });
        return inp;
      };
      const loadCell = !lc ? null : lc[0] === 'band'
        ? h('button', { type: 'button', class: 'band-btn', 'aria-label': `Band for set ${label}: ${s.band || s._ph?.band || 'none'}`, onclick: () => bandSheet(s.band || s._ph?.band || '', (v) => { s.band = v; save(); drawCards(); }) }, s.band || s._ph?.band || 'Band')
        : input([lc[0], null, 'decimal', lc[2]]);
      const key = `${xi}:${si}`;
      const effBtn = s.warmup ? h('span', { class: 'eff-none', 'aria-hidden': 'true' }, '')
        : h('button', { class: 'eff-btn' + (s.rpe ? ' set' : ''), 'aria-expanded': String(effOpen === key), 'aria-label': s.rpe ? `Set ${label} effort ${s.rpe}, change` : `Set ${label} effort`,
          onclick: () => { effOpen = effOpen === key ? null : key; drawCards(); } }, s.rpe ? String(s.rpe) : '–');
      const effRow = effOpen === key && !s.warmup ? h('div', { class: 'eff-pick', role: 'group', 'aria-label': `Set ${label} effort` },
        h('span', { class: 'small', style: { fontWeight: 600 } }, `Set ${label} effort`),
        h('div', { class: 'eff-scale' }, Array.from({ length: 10 }, (_, k) => k + 1).map(v => h('button', { 'aria-pressed': String(s.rpe === v),
          onclick: () => { s.rpe = s.rpe === v ? null : v; save(); effOpen = null; drawCards(); } }, String(v)))),
        h('div', { class: 'eff-anchors tiny muted' }, h('span', null, '1 easy'), h('span', null, '8 two reps left'), h('span', null, '10 nothing left'))) : null;
      return [h('div', { class: 'set-grid gx set-row' + (s.done ? ' done' : ''), style: { gridTemplateColumns: cols } },
        h('button', { class: 'set-n', 'aria-label': `Set ${label} options`, onclick: () => setMenu(ex, si) }, label),
        lastCell, loadCell, ...ms.map(input), effBtn,
        h('button', { class: 'done-btn', 'aria-pressed': String(!!s.done), 'aria-label': s.done ? `Set ${label} done` : `Mark set ${label} done`, onclick: () => {
          if (!s.done) {
            for (const k of ['weight', 'band', 'level', 'reps', 'time', 'distance', 'kcal', 'height', 'rounds']) if (!s[k] && s._ph?.[k]) s[k] = s._ph[k];
            if (!rowFilled(ex, s)) { toast(`Enter ${ms.map(m => m[1].toLowerCase()).join(' and ')} first`, 'error'); return; }
          }
          s.done = !s.done; save(); drawCards();
          if (s.done) afterSetDone(ex);
        } }, icon('check'))), effRow].filter(Boolean);
    });
    card.append(
      h('div', { class: 'card-head' },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } }, h('h2', { style: { font: '600 18px var(--body)' } }, ex.name),
          h('span', { class: 'small muted' }, [sub, contacts ? `${contacts} foot contacts` : null].filter(Boolean).join(' · '))),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, best,
          h('button', { class: 'icon-btn', 'aria-label': `Options for ${ex.name}`, onclick: () => exerciseMenu(xi) }, icon('more')))),
      h('div', { class: 'set-grid gx head', style: { gridTemplateColumns: cols } }, h('span', { style: { textAlign: 'center' } }, 'Set'), h('span', null, 'Last time'),
        lc ? h('span', null, lc[1]) : null, ...ms.map(m => h('span', null, m[1])), h('span', { style: { textAlign: 'center' } }, 'Effort'), h('span', { style: { textAlign: 'center' } }, 'Done')),
      ...rows,
      h('button', { class: 'btn sm dashed', style: { marginTop: '6px', borderStyle: 'dashed' }, onclick: () => {
        const prev = ex.sets[ex.sets.length - 1];
        ex.sets.push(blankSet({ weight: prev?.weight || '', band: prev?.band || '', level: prev?.level || '' })); save(); drawCards();
      } }, 'Add set'));
    return card;
  };

  /** Pick a band, or several together ("Black + Red"). */
  const bandSheet = (current, onPick) => {
    let picked = current ? current.split(/\s*\+\s*/).filter(Boolean) : [];
    const list = h('div', { class: 'stack', style: { gap: '8px' } });
    const draw = () => list.replaceChildren(
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Bands' }, myBands().map(b => h('button', { type: 'button', class: 'chip band-chip', 'aria-pressed': String(picked.includes(b.name)),
        onclick: () => { picked = picked.includes(b.name) ? picked.filter(x => x !== b.name) : [...picked, b.name]; draw(); } },
        h('i', { class: 'band-dot', style: { background: b.color }, 'aria-hidden': 'true' }), b.name))),
      h('p', { class: 'small muted', style: { margin: 0 } }, picked.length ? `Logged as ${picked.join(' + ')}. Two bands together add up.` : 'Pick one band, or two to use together.'));
    draw();
    const sh = openSheet({ title: 'Band', body: h('div', { class: 'stack' }, list,
      h('button', { class: 'btn primary block', onclick: () => { onPick(picked.join(' + ')); sh.close(); } }, 'Use this'),
      h('a', { class: 'small', href: '#/settings/bands', onclick: () => sh.close() }, 'Edit your bands')) });
  };

  /** EMOM, AMRAP, intervals, rounds and for time: the plan, the timer and the result. */
  const timedBlockCard = (entry, xi, label) => {
    const b = blockOf(entry.block);
    if (!b) return h('span');
    const items = b.items || [];
    const fmtName = { emom: 'EMOM', amrap: 'AMRAP', intervals: 'Intervals', rounds: 'Rounds', fortime: 'For time' }[b.format];
    const title = `${label} · ${items.map(i => i.name).join(' + ') || fmtName}, ${b.format === 'emom' ? `EMOM ${b.minutes} min` : b.format === 'amrap' ? `AMRAP ${fmtHold(b.cap_s)}`
      : b.format === 'fortime' ? `for time${b.cap_s ? `, ${fmtHold(b.cap_s)} cap` : ''}` : `${b.rounds} × ${fmtHold(b.work_s)}${b.rest_s ? ` / ${fmtHold(b.rest_s)} rest` : ''}`}`;
    const target = items.map(i => `${i.target || ''} ${i.unit || ''}`.trim()).filter(Boolean).join(', ');
    const timerKind = b.format;
    const phases = () => b.format === 'stations' ? stationPhases({ rounds: b.rounds || 1, works: items.map(it => workFor(b, it)), moveRest: b.move_rest_s || 0, rest: b.rest_s || 0 })
      : b.format === 'emom' ? emomPhases({ minutes: b.minutes, every: b.every_s || 60 })
      : b.format === 'amrap' ? amrapPhases({ cap: b.cap_s }) : b.format === 'fortime' ? forTimePhases({ cap: b.cap_s || null })
      : roundPhases({ rounds: b.rounds, work: b.work_s, rest: b.rest_s || 0 });
    // What the timer names in a round: every move of a circuit, or the one whose turn it is in a plain EMOM or intervals.
    const moves = (round, phase) => {
      const turn = b.format === 'stations' ? [items[phase?.move ?? 0]].filter(Boolean) : !b.track && ['emom', 'intervals'].includes(b.format) && items.length ? [items[(round - 1) % items.length]] : items;
      return turn.map(it => { const kg = b.track ? loadFor(b, it) : null; return { name: it.name, detail: kg ? `${liftDisplay(kg)} ${wUnit()}` : it.target ? `${it.target} ${it.unit || 'reps'}` : '' }; });
    };
    const startTimer = () => openRoundTimer({ moves, title: b.track ? (b.name || 'Circuit') : items.map(i => i.name).join(' + ') || fmtName,
      subtitle: b.track ? `${gearText(b.equipment, b.load_kg)} · ${timingText(b)}` : title.split(', ').slice(1).join(', '), kind: timerKind === 'intervals' ? 'rounds' : timerKind,
      phases: phases(), saved: b.timer || null, onChange: (t) => { b.timer = t; save(); },
      logMove: b.format === 'stations' ? (round, move) => moveLog({ b, round, move, save, workoutId: w.id || null }) : null,
      entry: b.track && b.format !== 'stations' ? (round, close) => entryPanel({ b, round, save, workoutId: w.id || null, onClose: close }) : null,
      onFinish: (r) => {
        b.timer = null;
        if (b.format === 'emom') b.hit = Array.from({ length: b.minutes }, (_, i) => (b.hit?.[i] ?? true) && i < r.rounds);
        if (b.format === 'amrap') b.result_rounds = r.count;
        if (b.format === 'fortime') b.result_s = r.work_s;
        if (['intervals', 'rounds'].includes(b.format)) b.result_rounds = r.rounds;
        if (b.format === 'stations') showUnfinished(b);
        b.done = true; save(); drawCards();
      } });
    if (b.track) return circuitCard({ b, label, save, redraw: drawCards, startTimer, onMenu: () => exerciseMenu(xi), workoutId: w.id || null,
      timerLabel: b.timer ? 'Back to the timer' : b.done ? 'Run the timer again' : 'Start the timer' });
    const stepper = (k, labelText) => h('div', { class: 'kv', style: { alignItems: 'center' } }, h('span', { style: { fontWeight: 600 } }, labelText),
      h('span', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
        h('button', { class: 'icon-btn bordered', 'aria-label': `Fewer ${labelText.toLowerCase()}`, onclick: () => { b[k] = Math.max(0, (b[k] || 0) - 1); save(); drawCards(); } }, icon('minus')),
        h('span', { class: 'num', style: { minWidth: '40px', textAlign: 'center', fontSize: '24px' } }, String(b[k] || 0)),
        h('button', { class: 'icon-btn bordered', 'aria-label': `More ${labelText.toLowerCase()}`, onclick: () => { b[k] = (b[k] || 0) + 1; save(); drawCards(); } }, icon('plus'))));
    let body;
    if (b.format === 'emom') {
      b.hit ??= Array.from({ length: b.minutes }, () => null);
      const hits = b.hit.filter(x => x === true).length;
      body = [h('div', { class: 'emom-dots', role: 'group', 'aria-label': `Minutes 1 to ${b.minutes}: ${hits} hit` },
        b.hit.map((x, i) => h('button', { class: 'emom-dot' + (x === true ? ' hit' : x === false ? ' miss' : ''), 'aria-label': `Minute ${i + 1}, ${x === true ? 'hit' : x === false ? 'missed' : 'not done'}`,
          onclick: () => { b.hit[i] = x === true ? false : x === false ? null : true; save(); drawCards(); } }, String(i + 1)))),
        h('span', { class: 'tiny muted' }, 'Tap a minute to mark it hit, missed or not done. Missed minutes still count toward load.')];
    } else if (b.format === 'amrap') body = [stepper('result_rounds', 'Rounds'), stepper('result_reps', 'Extra reps')];
    else if (b.format === 'fortime') {
      const tIn = h('input', { class: 'input', inputmode: 'numeric', value: b.result_s ? fmtHold(b.result_s) : '', placeholder: 'Time, like 8:45', 'aria-label': 'Finish time' });
      tIn.addEventListener('blur', () => { const v = parseHold(tIn.value); b.result_s = v; if (v) tIn.value = fmtHold(v); save(); });
      body = [h('label', { class: 'field' }, 'Finish time', tIn)];
    } else body = [stepper('result_rounds', 'Rounds done')];
    return h('section', { class: 'card', 'aria-label': title, style: { gap: '8px' } },
      h('div', { class: 'card-head' },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } }, h('h2', { style: { font: '600 18px var(--body)' } }, title),
          target ? h('span', { class: 'small muted' }, `${target}${b.format === 'emom' ? ' each minute' : b.format === 'amrap' ? ' each round' : ''}`) : null),
        h('button', { class: 'icon-btn', 'aria-label': `Options for ${title}`, onclick: () => exerciseMenu(xi) }, icon('more'))),
      ...body,
      h('button', { class: 'btn kcal block', onclick: startTimer }, icon('timer', 18), b.timer ? 'Back to the timer' : b.done ? 'Run the timer again' : `Start ${fmtName === 'Rounds' ? 'rounds' : fmtName} timer`));
  };

  const blockTitle = (b) => (!b ? 'Block' : `${(b.items || []).map(i => i.name).join(' + ') || b.format}, ${{ emom: 'EMOM', amrap: 'AMRAP', intervals: 'intervals', rounds: 'rounds', fortime: 'for time' }[b.format] || b.format}`);
  const nextBlockId = () => { for (let i = 0; i < 26 * 27; i++) { const id = i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)); if (!w.blocks.some(b => b.id === id)) return id; } return 'ZZ'; };
  const FORMATS = [
    ['straight', 'Straight sets', 'One exercise, rest between sets'], ['timeset', 'Time per set', 'One exercise, as many reps as you can in a set time'], ['superset', 'Superset', 'Two exercises back to back, then rest'],
    ['circuit', 'Circuit', '3 or more exercises in a loop, set rounds'], ['emom', 'EMOM', 'A task at the top of every minute'],
    ['amrap', 'AMRAP', 'As many rounds as possible in a time cap'], ['intervals', 'Intervals', 'Work and rest on a timer, Tabata included'],
    ['rounds', 'Rounds', 'Boxing-style rounds with rest between'], ['fortime', 'For time', 'Finish the work as fast as you can'],
  ];
  /** Add a block: straight sets, a superset or circuit, or a timed format. */
  const formatSheet = () => {
    let fmt = 'straight';
    const cfg = { rounds: 3, rest_s: 90, minutes: 8, every_s: 60, cap_min: 12, work_s: 180, rest_r: 60, irounds: 8, iwork: 20, irest: 10, cap_ft: '', tsets: 3, twork: 60, trest: 60 };
    let items = [];
    const UNITS = [['reps', 'reps'], ['cal', 'cal'], ['m', 'metres'], ['s', 'seconds']];
    openSheet({
      title: 'Add a block', tall: true,
      body: (sheet) => {
        const box = h('div', { class: 'stack', style: { gap: '14px' } });
        const num = (k, label, hint, unit) => h('label', { class: 'field' }, h('span', null, label, hint ? h('span', { class: 'tiny muted', style: { fontWeight: 400, marginLeft: '6px' } }, hint) : null),
          h('span', { class: 'rep-range' }, h('input', { inputmode: 'numeric', value: cfg[k], oninput: (e) => { cfg[k] = e.target.value; } }), unit ? h('span', { class: 'small muted' }, unit) : null));
        const addItem = () => pickExercise((ex) => {
          const m = measuresOf(ex);
          items.push({ exercise_id: ex.id, name: ex.name, target: '', unit: m.includes('calories') ? 'cal' : m.includes('distance') ? 'm' : m[0] === 'time' ? 's' : 'reps' });
          draw();
        });
        const itemRows = (withTarget) => h('div', { class: 'stack', style: { gap: '8px' } },
          ...items.map((it, i) => h('div', { class: 'block-item' },
            h('span', { class: 'title' }, `${i + 1}. ${it.name}`),
            withTarget ? h('input', { inputmode: 'decimal', value: it.target, placeholder: 'Target', 'aria-label': `${it.name} target`, oninput: (e) => { it.target = e.target.value; } }) : null,
            withTarget ? h('select', { 'aria-label': `${it.name} unit`, onchange: (e) => { it.unit = e.target.value; } }, UNITS.map(([v, l]) => h('option', { value: v, selected: it.unit === v }, l))) : null,
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Remove ${it.name}`, onclick: () => { items.splice(i, 1); draw(); } }, icon('close', 16)))),
          h('button', { class: 'btn sm dashed', type: 'button', onclick: addItem }, items.length ? 'Add another exercise' : 'Add an exercise'));
        const settings = () => {
          switch (fmt) {
            case 'straight': return [h('p', { class: 'note small' }, 'Pick the exercise. Sets fill from last time.')];
            case 'timeset': return [num('tsets', 'Sets'), num('twork', 'Time per set', null, 'seconds'), num('trest', 'Rest between sets', null, 'seconds')];
            case 'superset': case 'circuit': return [itemRows(false), num('rounds', 'Rounds'), num('rest_s', 'Rest after the last exercise', null, 'seconds'),
              h('p', { class: 'tiny muted' }, fmt === 'superset' ? 'Two exercises back to back. Rest comes after the second.' : 'Three or more in a loop. Rest comes after the last one.')];
            case 'emom': return [itemRows(true), num('minutes', 'Minutes'), num('every_s', 'Every', 'seconds, 60 for a minute', 's'),
              h('p', { class: 'tiny muted' }, 'Two exercises alternate: the first on odd minutes, the second on even.')];
            case 'amrap': return [itemRows(true), num('cap_min', 'Time cap', null, 'minutes')];
            case 'intervals': return [itemRows(false),
              h('div', { class: 'chips' }, [['Tabata', 8, 20, 10], ['30 / 30', 10, 30, 30], ['40 / 20', 8, 40, 20]].map(([n, r, a, b]) => h('button', { type: 'button', class: 'chip', onclick: () => { cfg.irounds = r; cfg.iwork = a; cfg.irest = b; draw(); } }, n))),
              num('irounds', 'Rounds'), num('iwork', 'Work', null, 'seconds'), num('irest', 'Rest', null, 'seconds')];
            case 'rounds': return [itemRows(false), num('rounds', 'Rounds'), num('work_s', 'Round', 'seconds, 180 is 3:00', 's'), num('rest_r', 'Rest between', null, 'seconds')];
            case 'fortime': return [itemRows(true), num('cap_ft', 'Time cap', 'optional', 'minutes')];
          }
          return [];
        };
        const create = async () => {
          if (fmt === 'straight') { pickExercise(async (ex) => { w.exercises.push(await newEntry(ex)); save(); sheet.close(); drawCards(); }); return; }
          if (fmt === 'timeset') {
            const v = (k, d) => { const x = parseInt(cfg[k], 10); return Number.isFinite(x) && x >= 0 ? x : d; };
            pickExercise(async (ex) => {
              const e = await newEntry(ex);
              if (canTimeSets(e)) { e.sets = blankSets(ex, Math.min(20, Math.max(1, v('tsets', 3)))); e.timer = { work_s: Math.max(5, v('twork', 60)), rest_s: v('trest', 60) }; }
              else toast(`${ex.name} isn't counted in reps, so it's added the usual way`);
              w.exercises.push(e); save(); sheet.close(); drawCards();
            });
            return;
          }
          const need = fmt === 'superset' ? 2 : fmt === 'circuit' ? 3 : 1;
          if (items.length < need) { toast(fmt === 'superset' ? 'Add two exercises' : fmt === 'circuit' ? 'Add at least three exercises' : 'Add an exercise', 'error'); return; }
          const id = nextBlockId();
          const n = (k, d) => Math.max(0, parseInt(cfg[k], 10) || d);
          if (fmt === 'superset' || fmt === 'circuit') {
            const all = await exercises();
            const rounds = n('rounds', 3);
            w.blocks.push({ id, format: fmt, rounds, rest_s: n('rest_s', 90) });
            for (const it of items) { const e = await newEntry(all.find(x => x.id === it.exercise_id) || { id: it.exercise_id, name: it.name }, rounds); e.sets = e.sets.slice(0, Math.max(rounds, 1)); while (e.sets.filter(s => !s.warmup).length < rounds) e.sets.push(blankSet()); e.block = id; w.exercises.push(e); }
          } else {
            const b = { id, format: fmt, items: items.map(i => ({ ...i })) };
            if (fmt === 'emom') Object.assign(b, { minutes: n('minutes', 8), every_s: n('every_s', 60) || 60 });
            if (fmt === 'amrap') b.cap_s = n('cap_min', 12) * 60;
            if (fmt === 'intervals') Object.assign(b, { rounds: n('irounds', 8), work_s: n('iwork', 20), rest_s: n('irest', 10) });
            if (fmt === 'rounds') Object.assign(b, { rounds: n('rounds', 6), work_s: n('work_s', 180), rest_s: n('rest_r', 60) });
            if (fmt === 'fortime') b.cap_s = cfg.cap_ft ? n('cap_ft', 0) * 60 || null : null;
            w.blocks.push(b);
            w.exercises.push({ type: 'block', block: id, sets: [] });
          }
          save(); sheet.close(); drawCards();
        };
        const draw = () => box.replaceChildren(
          h('button', { class: 'btn soft block', onclick: () => { sheet.close(); circuitSheet({ pick: pickExercise, onSave: (c) => {
            const id = nextBlockId();
            w.blocks.push({ ...c, id });
            w.exercises.push({ type: 'block', block: id, sets: [] });
            save(); drawCards();
          } }); } }, icon('timer', 18), 'Timed circuit with reps per round'),
          h('div', { class: 'load-cards', role: 'radiogroup', 'aria-label': 'Block format' }, FORMATS.map(([k, n, d]) => h('button', { type: 'button', role: 'radio', class: 'load-card', 'aria-checked': String(fmt === k),
            onclick: () => { fmt = k; if (k === 'circuit') cfg.rest_s = 120; if (k === 'superset') cfg.rest_s = 90; draw(); } },
            h('span', { class: 'lc-ring', 'aria-hidden': 'true' }), h('span', { class: 'main' }, h('span', { class: 'title' }, n), h('span', { class: 'tiny muted' }, d))))),
          h('div', { class: 'stack', style: { gap: '12px' } }, ...settings()),
          h('button', { class: 'btn primary block', onclick: create }, fmt === 'straight' || fmt === 'timeset' ? 'Pick the exercise' : `Add ${FORMATS.find(f => f[0] === fmt)[1].toLowerCase()} block`));
        draw();
        sheet.body.append(box);
      },
    });
  };

  const setMenu = (ex, si) => {
    const s = ex.sets[si];
    const sh = openSheet({ title: 'Set options', body: h('div', { class: 'stack' },
      h('button', { class: 'btn block', onclick: () => { s.warmup = !s.warmup; ex.run = null; save(); sh.close(); drawCards(); } }, s.warmup ? 'Make it a working set' : 'Mark as warm-up'),
      h('button', { class: 'btn block danger', onclick: () => { if (w.hold && w.exercises[w.hold.xi] === ex) endHold(false); ex.sets.splice(si, 1); ex.run = null; save(); sh.close(); drawCards(); } }, 'Delete set')) });
  };
  const exerciseMenu = (xi) => {
    const ex = w.exercises[xi];
    if (ex.type === 'block') {
      const blk = blockOf(ex.block);
      const sh = openSheet({ title: blk?.track ? (blk.name || 'Circuit') : 'Block options', body: h('div', { class: 'stack' },
        blk?.track ? h('button', { class: 'btn block', onclick: () => { sh.close(); circuitSheet({ block: blk, pick: pickExercise, title: 'Edit circuit', onSave: (c) => {
          const keep = { id: blk.id, grid: blk.grid, totals: blk.totals, timer: blk.timer, done: blk.done };
          const old = blk.items || [];
          // Keep each move's numbers when moves are reordered, added or removed.
          keep.grid = (blk.grid || []).map(row => c.items.map(it => { const i = old.findIndex(o => o.exercise_id === it.exercise_id); return i < 0 ? '' : row?.[i] ?? ''; }));
          Object.keys(blk).forEach(k => delete blk[k]); Object.assign(blk, c, keep); save(); drawCards();
        } }); } }, 'Edit circuit') : null,
        blk?.cid ? h('a', { class: 'btn block', href: `#/train/circuit/${blk.cid}`, onclick: () => sh.close() }, 'Circuit history') : null,
        w.exercises.length > 1 ? h('button', { class: 'btn block', onclick: () => { sh.close(); reorderSheet(); } }, 'Reorder') : null,
        h('button', { class: 'btn block danger', onclick: () => { w.exercises.splice(xi, 1); w.blocks = w.blocks.filter(b => b.id !== ex.block); save(); sh.close(); drawCards(); } }, 'Remove block')) });
      return;
    }
    const sh = openSheet({ title: ex.name, body: h('div', { class: 'stack' },
      h('a', { class: 'btn block', href: `#/train/exercise/${ex.exercise_id}`, onclick: () => sh.close() }, 'History and progress'),
      w.exercises.length > 1 ? h('button', { class: 'btn block', onclick: () => { sh.close(); reorderSheet(); } }, 'Reorder exercises') : null,
      ex.sets.some(s => s.warmup) || isTimed(ex) ? null : h('button', { class: 'btn block', onclick: async () => {
        sh.close();
        const work = Math.max(0, ...ex.sets.filter(s => !s.warmup).map(s => parseFloat(s.weight || s._phW) || 0));
        const all = await exercises();
        const ramp = warmupRamp(work, all.find(e => e.id === ex.exercise_id)?.equipment);
        if (!ramp.length) { toast('Enter a working weight first', 'error'); return; }
        ex.sets.unshift(...ramp.map(r => ({ weight: String(r.w), reps: String(r.r), warmup: true, done: false })));
        ex.run = null; save(); drawCards();
      } }, 'Add warm-ups'),
      canTimeSets(ex) && !['superset', 'circuit'].includes(blockOf(ex.block)?.format) ? h('button', { class: 'btn block', onclick: () => { sh.close(); setTimerSheet(ex); } }, icon('timer', 18), ex.timer ? 'Change time per set' : 'Time per set') : null,
      h('button', { class: 'btn block', onclick: () => { sh.close(); pickExercise(async (n) => {
        if (w.hold?.xi === xi) endHold(false);
        // Same kind of sets: keep them. Reps to time (or back): start fresh with as many sets.
        const entry = !isTimed(n) && !isTimed(ex) ? entryFor(n, ex.sets.map(s => ({ ...s, done: false })))
          : await newEntry(n, Math.max(1, ex.sets.filter(s => !s.warmup && s.side !== 'R').length));
        if (ex.timer && canTimeSets(entry)) entry.timer = ex.timer;
        w.exercises[xi] = entry; save(); drawCards();
      }); } }, 'Replace exercise'),
      h('button', { class: 'btn block danger', onclick: () => { if (w.hold?.xi === xi) endHold(false); else if (w.hold && w.hold.xi > xi) w.hold.xi--; w.exercises.splice(xi, 1); save(); sh.close(); drawCards(); } }, 'Remove exercise')) });
  };

  const reorderSheet = () => {
    openSheet({
      title: 'Reorder exercises',
      onClose: () => drawCards(),
      body: (sheet) => {
        const list = h('div', { class: 'list' });
        const draw = () => list.replaceChildren(...w.exercises.map((ex, i) => h('div', { class: 'list-row sort-row', 'data-key': String(i), 'data-label': ex.name },
          gripHandle(ex.name),
          h('div', { class: 'main' }, h('span', { class: 'title' }, ex.type === 'block' ? blockTitle(blockOf(ex.block)) : ex.name), h('span', { class: 'small muted' }, ex.type === 'block' ? 'Timed block' : `${ex.sets.filter(s => s.done).length} of ${ex.sets.length} sets done`)))));
        makeSortable(list, { onChange: (keys) => { if (w.hold) endHold(false); w.exercises = keys.map(k => w.exercises[+k]); save(); draw(); } });
        draw();
        sheet.body.append(h('p', { class: 'note small' }, 'Drag the handle to move an exercise.'), list, h('button', { class: 'btn primary block', onclick: () => sheet.close() }, 'Done'));
      },
    });
  };

  const collectSets = () => {
    const sets = [];
    w.exercises.forEach((ex) => (ex.type ? [] : ex.sets).forEach((s) => {
      const blk = ex.block && blockOf(ex.block) ? ex.block : null;
      if (cardType(ex) === 'generic') {
        if (!s.done && !rowFilled(ex, s)) return;
        const row = { ...s };
        for (const k of ['weight', 'band', 'level']) if (!row[k] && s._ph?.[k]) row[k] = s._ph[k];
        const set = rowToSet(ex, row);
        if (!Object.entries(set).some(([k, v]) => v != null && !['weight_kg', 'band', 'level'].includes(k))) return;
        sets.push({ exercise_id: ex.exercise_id, position: sets.length, ...set, side: s.side || null, warmup: s.warmup, rpe: s.warmup ? null : (s.rpe || null), block: blk });
        return;
      }
      if (isTimed(ex)) {
        // A timed set needs a time; added weight only counts when the weight box is showing.
        const sec = parseHold(s.time);
        if (!sec) return;
        sets.push({ exercise_id: ex.exercise_id, position: sets.length, reps: null, duration_s: sec, side: s.side || null, warmup: s.warmup, rpe: s.warmup ? null : (s.rpe || null), block: blk,
          weight_kg: ex.weighted && s.weight !== '' && s.weight != null ? fromDisplayW(String(s.weight).replace(',', '.')) : null });
        return;
      }
      const reps = parseInt(s.reps || '', 10);
      if (!s.done && !reps) return;
      sets.push({ exercise_id: ex.exercise_id, position: sets.length, reps: reps || null, weight_kg: s.weight !== '' ? fromDisplayW(String(s.weight).replace(',', '.')) : null, warmup: s.warmup, rpe: s.warmup ? null : (s.rpe || null), block: blk });
    }));
    // Timed blocks become sets: each EMOM minute hit, AMRAP rounds, interval rounds, rounds, for-time work.
    for (const entry of w.exercises.filter(e => e.type === 'block')) {
      const b = blockOf(entry.block);
      if (!b) continue;
      const items = b.items || [];
      if (b.track) {
        if (b.track !== 'per_move') continue;
        const rows = rowsFor(b);
        for (let r = 0; r < rows; r++) items.forEach((it, i) => {
          const raw = b.grid?.[r]?.[i];
          const v = raw === '' || raw == null ? null : it.unit === 's' ? parseHold(String(raw)) : parseFloat(String(raw).replace(',', '.'));
          if (v == null || !Number.isFinite(v) || v <= 0) return;
          const o = { reps: null, kcal: null, distance_m: null, duration_s: null };
          if (it.unit === 'cal') o.kcal = v; else if (it.unit === 'm') o.distance_m = v; else if (it.unit === 's') o.duration_s = v; else o.reps = Math.round(v);
          sets.push({ exercise_id: it.exercise_id, position: sets.length, weight_kg: loadFor(b, it), warmup: false, rpe: null, block: b.id, round_no: r + 1, equipment: b.equipment || null, ...o });
        });
        continue;
      }
      const unitSet = (it, mult = 1) => {
        const v = (+it.target || 0) * mult;
        const o = { reps: null, kcal: null, distance_m: null, duration_s: null };
        if (it.unit === 'cal') o.kcal = v; else if (it.unit === 'm') o.distance_m = v; else if (it.unit === 's') o.duration_s = v; else o.reps = Math.round(v);
        return o;
      };
      const push = (it, o) => sets.push({ exercise_id: it.exercise_id, position: sets.length, weight_kg: it.weight_kg ?? null, warmup: false, rpe: null, block: b.id, ...o });
      if (b.format === 'emom') (b.hit || []).forEach((x, i) => { if (x === true && items.length) { const it = items[i % items.length]; push(it, unitSet(it)); } });
      else if (b.format === 'amrap') items.forEach((it, i) => { if (b.result_rounds || (i === 0 && b.result_reps)) push(it, unitSet(it, b.result_rounds || 0)); });
      else if (b.format === 'fortime') { if (b.result_s) items.forEach(it => push(it, unitSet(it))); }
      else if (b.format === 'rounds') items.forEach(it => { if (b.result_rounds) push(it, { rounds: b.result_rounds, duration_s: b.result_rounds * b.work_s }); });
      else if (b.format === 'intervals') for (let r = 0; r < (b.result_rounds || 0); r++) { const it = items[r % Math.max(1, items.length)]; if (it) push(it, { duration_s: b.work_s, ...(it.target ? unitSet(it) : {}), ...(it.unit === 's' || !it.target ? { duration_s: b.work_s } : {}) }); }
    }
    return sets;
  };
  const blocksOut = () => w.blocks.filter(b => w.exercises.some(e => e.block === b.id)).map(b => ({ label: b.id, format: b.format, rounds: b.rounds, rest_s: b.rest_s, work_s: b.work_s, move_rest_s: b.move_rest_s,
    minutes: b.minutes, every_s: b.every_s, cap_s: b.cap_s, target: (b.items || []).map(i => `${i.target || ''} ${i.unit || ''}`.trim()).join(', ') || null,
    result_rounds: b.track ? [...Array(rowsFor(b)).keys()].filter(r => (b.track === 'total' ? b.totals?.[r] : (b.grid?.[r] || []).join('')) ).length : b.result_rounds,
    result_reps: b.result_reps, result_s: b.result_s, hit: b.hit?.map(x => x === true) || null, name: b.name || (b.items || []).map(i => i.name).join(' + ') || null,
    ...(b.track ? { cid: b.cid, track: b.track, equipment: b.equipment || null, load_kg: b.load_kg ?? null, same_load: b.same_load !== false,
      items: (b.items || []).map(i => ({ exercise_id: i.exercise_id, name: i.name, unit: i.unit || 'reps', load_kg: i.load_kg ?? null, work_s: i.work_s ?? null })),
      round_totals: b.track === 'total' ? (b.totals || []).map(v => (v === '' || v == null ? null : parseInt(v, 10))) : null } : {}) }));
  const save_ = async (effort) => {
    const sets = collectSets();
    try {
      const r = await post('workouts/save', { id: w.id, date: w.date, name: w.name, notes: w.notes || null, duration_min: w.duration_min || minutes(), effort: effort || null,
        started_at: w.id ? (w.orig_started_at ?? null) : Math.round(w.started_at / 1000), sets, blocks: blocksOut() });
      const recs = w.recs || [];
      dropHold(); writeActive(null); histCache.clear(); dropCircuitInfo(); stopRest();
      toast(r.queued ? 'Workout saved offline. It will sync when you reconnect.' : 'Workout saved');
      const after = r.queued ? '#/train' : `#/train/${r.workout.id}`;
      if (!r.queued && state.settings?.game?.on !== false) { try { sessionStorage.setItem('ff_recap', JSON.stringify({ id: r.workout.id, name: w.name, recs })); } catch {} }
      // A cool-down attached to the routine (or the scheduled session) comes next.
      location.hash = w.cooldown_id && !r.queued ? `#/train/stretch/run/${w.cooldown_id}?next=${encodeURIComponent(after)}` : after;
    } catch (e) { toast(e.message, 'error'); }
  };
  const finish = async () => {
    const sets = collectSets();
    if (!sets.length) {
      if (await confirmSheet('Nothing logged', 'No sets have reps or times yet. Discard this workout?', 'Discard')) { stopRest(); dropHold(); writeActive(null); location.hash = '#/train'; }
      return;
    }
    const kinds = Object.fromEntries((await exercises()).map(e => [e.id, e.kind || 'lift']));
    const work = sets.filter(s => !s.warmup);
    const vol = work.filter(s => ['lift', 'olympic'].includes(kinds[s.exercise_id] || 'lift')).reduce((a, s) => a + (s.weight_kg || 0) * (s.reps || 0), 0);
    const efforts = work.map(s => s.rpe).filter(Boolean);
    let effort = w.effort || null;
    openSheet({
      title: 'Finish workout',
      body: (sheet) => {
        const scale = h('div', { class: 'eff-scale' });
        const drawScale = () => scale.replaceChildren(...Array.from({ length: 10 }, (_, k) => k + 1).map(v => h('button', { 'aria-pressed': String(effort === v), onclick: () => { effort = effort === v ? null : v; w.effort = effort; save(); drawScale(); } }, String(v))));
        drawScale();
        sheet.body.append(
          h('div', { class: 'grid-3' },
            h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, work.length), h('span', { class: 'label' }, 'working sets')),
            h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, efforts.length ? fmt1(efforts.reduce((a, b) => a + b, 0) / efforts.length) : '-'), h('span', { class: 'label' }, 'average set effort')),
            h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, fmt0(toDisplayW(vol))), h('span', { class: 'label' }, `${wUnit()} volume`))),
          h('div', { class: 'field' }, h('span', null, 'How hard was the whole session?'), h('span', { class: 'tiny muted', style: { fontWeight: 400 } }, 'Optional. 1 is easy, 10 is everything you had.'), scale),
          h('button', { class: 'btn primary block', onclick: () => { sheet.close(); save_(effort); } }, 'Save workout'));
      },
    });
  };

  drawCards();
  root.replaceChildren(
    h('header', { class: 'page-head' },
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, elapsed, nameBtn),
      h('div', { class: 'actions' },
        h('button', { class: 'btn sm ghost', onclick: async () => { if (await confirmSheet('Discard workout?', 'Everything logged in this session will be lost.', 'Discard')) { stopRest(); dropHold(); writeActive(null); location.hash = '#/train'; } } }, 'Discard'),
        h('button', { class: 'btn sm primary', onclick: finish }, 'Finish'))),
    workoutLayout(w, cards, restBox,
      h('button', { class: 'btn block', onclick: () => formatSheet() }, 'Add exercise, superset or circuit'),
      h('label', { class: 'field' }, 'Notes', h('textarea', { oninput: (e) => { w.notes = e.target.value; save(); } }, w.notes || ''))));

  // A hold that was running when you left (or the app reloaded) carries on from its timestamps.
  if (w.hold) { runHold(); if (w.hold?.full) buildFull(); }

  const tick = setInterval(() => { elapsed.textContent = `In progress, ${minutes()} min`; }, 30000);
  return () => {
    clearInterval(tick); clearInterval(restTimer); restTimer = null; document.removeEventListener('visibilitychange', onVisible);
    clearInterval(holdInt); holdInt = null; holdUI.full?.root.remove(); holdUI.full = null; keepAwake(false);
  };
}

/**
 * The live workout: on a phone, the rest timer above the exercise cards. On a wide screen, three columns:
 * the workout outline (click to jump), the cards, and the rest timer with totals so far.
 */
function workoutLayout(w, cards, restBox, ...rest) {
  const outline = h('div', { class: 'wl-outline' });
  const soFar = h('div', { class: 'wl-sofar card' });
  const draw = () => {
    const entries = w.exercises;
    outline.replaceChildren(h('h2', null, w.name), ...entries.map((ex, i) => {
      const isBlock = ex.type === 'block';
      const b = isBlock ? (w.blocks || []).find(x => x.id === ex.block) : null;
      const sets = isBlock ? [] : (ex.sets || []).filter(x => !x.warmup);
      const done = sets.filter(x => x.done).length;
      const all = sets.length && done === sets.length;
      return h('button', { class: 'wl-item' + (all ? ' done' : ''), type: 'button', onclick: () => cards.children[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
        h('span', { class: 'wl-dot', 'aria-hidden': 'true' }, all ? icon('check', 12) : null),
        h('span', { class: 'wl-name' }, isBlock ? (b?.name || 'Timed block') : ex.name),
        h('span', { class: 'tiny muted' }, isBlock ? `${b?.rounds || ''} rounds`.trim() : `${done} of ${sets.length}`));
    }));
    const work = entries.filter(e => !e.type).flatMap(e => (e.sets || []).filter(x => x.done && !x.warmup));
    const vol = work.reduce((a, x) => a + (fromDisplayW(x.weight) || 0) * (parseInt(x.reps, 10) || 0), 0);
    soFar.replaceChildren(...[h('h2', null, 'So far'), h('div', { class: 'grid-2' },
      h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '26px' } }, fmt0(toDisplayW(vol))), h('span', { class: 'label' }, `Volume, ${wUnit()}`)),
      h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '26px' } }, String(work.length)), h('span', { class: 'label' }, 'Sets done'))),
      (w.recs || []).length ? h('span', { class: 'small', style: { fontWeight: 600, color: 'var(--warn-ink)' } }, `${w.recs.length} record${w.recs.length === 1 ? '' : 's'} today`) : null].filter(Boolean));
  };
  draw();
  new MutationObserver(() => draw()).observe(cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
  return h('div', { class: 'workout-layout' },
    h('aside', { class: 'wl-left', 'aria-label': 'Workout outline' }, h('div', { class: 'card' }, outline)),
    h('div', { class: 'wl-main stack' }, cards, ...rest),
    h('aside', { class: 'wl-right', 'aria-label': 'Rest timer and totals' }, restBox, soFar));
}

/* ---------- saved workout ---------- */

async function renderSaved(root, id) {
  root.replaceChildren(loading());
  const [{ workout: w }, exList, sum] = await Promise.all([get('workouts/get', { id }), exercises(), get('workouts/summary', { id }).catch(() => null)]);
  setTimeout(() => showRecap(id), 400);
  const defs = Object.fromEntries(exList.map(e => [e.id, e]));
  const blockFmt = Object.fromEntries((w.blocks || []).map(b => [b.label, b]));
  const tracked = (w.blocks || []).filter(b => b.track);
  const inCircuit = (s) => s.round_no && blockFmt[s.block]?.track;
  const groups = [];
  w.sets.forEach(s => {
    if (inCircuit(s)) return;
    let g = groups[groups.length - 1];
    if (!g || g.exercise_id !== s.exercise_id || g.block !== (s.block || null)) { g = { exercise_id: s.exercise_id, name: s.exercise, block: s.block || null, sets: [] }; groups.push(g); }
    g.sets.push(s);
  });
  root.replaceChildren(
    pageHead(`${shortDate(w.date)}${w.duration_min ? `, ${w.duration_min} min` : ''}`, w.name, [
      h('button', { class: 'btn sm', onclick: async () => {
        if (readActive()) { toast('Finish or discard the workout in progress first', 'error'); return; }
        const by = Object.fromEntries((await exercises()).map(e => [e.id, e]));
        writeActive({ id: w.id, name: w.name, date: w.date, notes: w.notes, duration_min: w.duration_min, effort: w.effort, started_at: Date.now(), orig_started_at: w.started_at ?? null,
          exercises: groups.map(g => {
            const def = by[g.exercise_id] || { id: g.exercise_id, name: g.name, measure: g.sets[0]?.measure, kind: g.sets[0]?.kind };
            const sets = g.sets.map(s => blankSet({ ...setToRow(s), side: s.side || null, warmup: s.warmup, rpe: s.rpe || null, done: true }));
            const e = entryFor({ ...def, name: g.name, measure: g.sets[0]?.measure || def.measure }, sets, g.sets.some(s => s.weight_kg));
            if (g.block) e.block = g.block;
            return e;
          }),
          blocks: (w.blocks || []).map(b => {
            const nb = { ...b, id: b.label };
            if (b.track) {
              // Rebuild the rounds grid from the saved sets.
              const items = b.items || [];
              const mine = w.sets.filter(s => s.block === b.label && s.round_no);
              const n = Math.max(0, ...mine.map(s => s.round_no), (b.round_totals || []).length);
              const val = (s, it) => (it.unit === 's' ? s.duration_s : it.unit === 'cal' ? s.kcal : it.unit === 'm' ? s.distance_m : s.reps);
              nb.grid = Array.from({ length: n }, (_, r) => items.map(it => { const s = mine.find(x => x.round_no === r + 1 && x.exercise_id === it.exercise_id); return s && val(s, it) != null ? String(val(s, it)) : ''; }));
              nb.totals = (b.round_totals || []).map(v => (v == null ? '' : String(v)));
              if (b.format === 'amrap' || b.format === 'fortime') nb.rounds = Math.max(b.rounds || 1, n);
              nb.done = true;
            }
            return nb;
          }) });
        // Circuits come back as their blocks, where they were in the workout.
        const act = readActive();
        tracked.forEach(b => {
          const pos = w.sets.find(s => s.block === b.label && s.round_no)?.position ?? Infinity;
          const at = groups.filter(g => (g.sets[0]?.position ?? 0) < pos).length;
          act.exercises.splice(Math.min(at, act.exercises.length), 0, { type: 'block', block: b.label, sets: [] });
        });
        writeActive(act);
        location.hash = '#/train/active';
      } }, 'Edit'),
      h('button', { class: 'btn sm ghost danger', onclick: async () => {
        if (!(await confirmSheet('Delete workout?', `Delete ${w.name} from ${shortDate(w.date)}?`))) return;
        await post('workouts/delete', { id: w.id }); histCache.clear(); toast('Workout deleted'); location.hash = '#/train';
      } }, 'Delete')]),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      sum ? workoutSummary(sum) : null,
      sum ? null : h('div', { class: 'card', style: { display: 'grid', gridTemplateColumns: `repeat(${w.effort ? 4 : 3}, minmax(0, 1fr))` } },
        h('div', { class: 'stat' }, h('span', { class: 'num' }, w.set_count), h('span', { class: 'label' }, 'working sets')),
        w.effort ? h('div', { class: 'stat' }, h('span', { class: 'num' }, `${w.effort}/10`), h('span', { class: 'label' }, 'session effort')) : null,
        h('div', { class: 'stat' }, h('span', { class: 'num' }, fmt0(toDisplayW(w.volume_kg))), h('span', { class: 'label' }, `${wUnit()} volume`)),
        h('div', { class: 'stat' }, h('span', { class: 'num' }, groups.length), h('span', { class: 'label' }, 'exercises'))),
      ...tracked.map(b => savedCircuit(b, w.sets)),
      ...(w.blocks || []).filter(b => !b.track && !['straight', 'superset', 'circuit'].includes(b.format)).map(b => h('section', { class: 'card', 'aria-label': `Block ${b.label}` },
        h('div', { class: 'card-head' }, h('h2', { style: { font: '600 18px var(--body)' } }, `${b.name || 'Block'}, ${{ emom: 'EMOM', amrap: 'AMRAP', intervals: 'intervals', rounds: 'rounds', fortime: 'for time' }[b.format]}`),
          h('span', { class: 'small muted' }, b.format === 'emom' ? `${(b.hit || []).filter(Boolean).length} of ${b.minutes} minutes hit` : b.format === 'amrap' ? `${b.result_rounds || 0} rounds${b.result_reps ? ` + ${b.result_reps} reps` : ''} in ${fmtHold(b.cap_s)}`
            : b.format === 'fortime' ? (b.result_s ? `Done in ${fmtHold(b.result_s)}` : 'Not finished') : `${b.result_rounds || 0} of ${b.rounds} rounds`)),
        b.target ? h('span', { class: 'small muted' }, b.target) : null)),
      ...groups.map(g => h('section', { class: 'card', 'aria-label': g.name },
        h('div', { class: 'card-head' }, h('h2', { style: { font: '600 18px var(--body)' } }, g.block && blockFmt[g.block] && ['superset', 'circuit'].includes(blockFmt[g.block].format) ? `${g.block} · ` : '', h('a', { href: `#/train/exercise/${g.exercise_id}`, style: { color: 'inherit' } }, g.name)),
          h('span', { class: 'small muted' }, (() => {
            if (defs[g.exercise_id] && cardType(defs[g.exercise_id]) === 'generic') return [defs[g.exercise_id].category, LOAD_NAME[loadOf(defs[g.exercise_id])]].filter(Boolean).join(', ');
            if (g.sets[0]?.measure === 'time') { const b = Math.max(0, ...g.sets.map(s => s.duration_s || 0)); return b ? `Longest ${fmtHold(b)}` : ''; }
            const b = Math.max(0, ...g.sets.filter(s => !s.warmup).map(s => e1rm(s.weight_kg, s.reps) || 0)); return b ? `e1RM ${liftDisplay(b)} ${wUnit()}` : ''; })())),
        h('table', { class: 'table' }, h('tbody', null, (() => { let n = 0; return g.sets.map(s => h('tr', null,
          h('td', { class: 'muted', style: { width: '40px' } }, s.warmup ? 'W' : `${s.side === 'R' && n ? n : ++n}${s.side || ''}`),
          h('td', null, defs[g.exercise_id] && cardType(defs[g.exercise_id]) === 'generic' ? setText(defs[g.exercise_id], s) : s.measure === 'time' || s.duration_s != null ? holdText(s)
            : `${s.weight_kg != null ? `${liftDisplay(s.weight_kg)} ${wUnit()}` : 'Bodyweight'} x ${s.reps ?? '-'}`),
          h('td', { class: 'r muted' }, s.rpe ? `Effort ${s.rpe}` : ''))); })())))),
      w.notes ? h('section', { class: 'card' }, h('h2', null, 'Notes'), h('p', { style: { whiteSpace: 'pre-wrap' } }, w.notes)) : null));
}

/* ---------- exercise history ---------- */

const equipPick = new Map(); // exercise id -> equipment filter on its history
async function renderExercise(root, id) {
  root.replaceChildren(loading());
  histCache.delete(id);
  const [allHist, exs] = await Promise.all([history(id), exercises(), loadSummary()]);
  const hist = byEquip(allHist, equipPick.get(id) || null);
  const eqChips = equipFilter(allHist, equipPick.get(id) || null, (k) => { equipPick.set(id, k); renderExercise(root, id); });
  const ex = exs.find(e => e.id === id) || { name: 'Exercise' };
  const extra = [circuitMoveCard(hist, ex)].filter(Boolean);
  // The equipment chips go under the title, whichever layout this exercise uses.
  const chipsUnderTitle = () => { if (eqChips) root.firstElementChild?.after(h('div', { style: { margin: '-4px 0 12px' } }, eqChips)); };
  if (ex.id && cardType(ex) === 'generic') { renderGenericExercise(root, ex, hist, extra); chipsUnderTitle(); return; }
  if (isTimed(ex) || hist.some(x => x.sets.some(s => s.duration_s != null && !s.round_no))) { renderTimedExercise(root, ex, hist, extra); chipsUnderTitle(); return; }
  // The estimated max uses straight sets only; circuit rounds have their own card.
  const sessions = [...hist].reverse().filter(s => s.sets.some(x => !x.warmup && !x.round_no));
  const best = sessions.map(s => Math.max(0, ...s.sets.filter(x => !x.warmup && !x.round_no).map(x => e1rm(x.weight_kg, x.reps) || 0)) || null);
  root.replaceChildren(
    pageHead([ex.muscle, ex.equipment].filter(Boolean).join(', ') || 'Exercise', ex.name, [
      h('button', { class: 'btn sm ghost', onclick: () => editExercise(ex, () => { exercisesCache = null; location.hash = '#/train'; }) }, 'Edit')]),
    h('div', { class: 'stack' }, h('div', { class: 'row' },
      // A move only ever done in circuits has no straight sets to estimate a max from.
      !sessions.length && extra.length ? null : relCard(ex, sessions, best, () => renderExercise(root, id)),
      h('section', { class: 'card grow-2', 'aria-label': 'Sessions' },
        h('h2', null, 'Sessions'),
        hist.length ? h('div', { class: 'list' }, hist.slice(0, 30).map(s => sessionRow(s, s.sets.filter(x => !x.warmup && !x.round_no).map(x => `${liftDisplay(x.weight_kg) || 'BW'}x${x.reps ?? '-'}`).join(', '))))
          : h('p', { class: 'note' }, 'Not logged yet.'))),
    ...extra));
  chipsUnderTitle();
}

/** Estimated max card, in pounds or as a multiple of trend weight on each session's date. */
function relCard(ex, sessions, best, redraw) {
  let rel = false;
  try { rel = localStorage.getItem('ff_rel') === '1'; } catch {}
  const bwAt = sessions.map(s => trendKgOn(s.date));
  const vals = rel ? best.map((b, i) => (b && bwAt[i] ? b / bwAt[i] : null)) : best.map(toDisplayW);
  const lastI = best.map((b, i) => (b ? i : -1)).filter(i => i >= 0).pop();
  const nowBw = trendKgOn(todayISO());
  const cur = lastI == null ? null : best[lastI];
  const curRel = cur && nowBw ? cur / nowBw : null;
  const firstRel = vals.find(v => v != null);
  const marks = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3];
  const next = curRel ? marks.find(m => m > curRel + 0.004) : null;
  const sw = h('div', { class: 'segmented', role: 'tablist', 'aria-label': 'Show strength as', style: { alignSelf: 'flex-start' } },
    [['0', `Pounds`.replace('Pounds', wUnit() === 'kg' ? 'Kilograms' : 'Pounds')], ['1', '× bodyweight']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String((rel ? '1' : '0') === k),
      onclick: () => { try { localStorage.setItem('ff_rel', k); } catch {} redraw(); } }, l)));
  return h('section', { class: 'card grow-3', 'aria-label': 'Estimated one-rep max' },
    h('div', { class: 'card-head' }, h('h2', null, 'Estimated 1-rep max'), sw),
    cur ? h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' } },
      h('span', { class: 'num', style: { fontSize: '40px' } }, rel ? (curRel ? `${curRel.toFixed(2)}×` : '-') : liftDisplay(cur), rel ? null : h('span', { class: 'unit' }, ` ${wUnit()}`)),
      h('span', { class: 'small muted' }, rel ? `${liftDisplay(cur)} ${wUnit()} at ${nowBw ? `${toDisplayW(nowBw).toFixed(1)} ${wUnit()} trend weight` : 'no trend weight yet'}`
        : curRel ? `${curRel.toFixed(2)}× your trend weight` : ''),
      rel && firstRel != null && curRel != null && Math.abs(curRel - firstRel) >= 0.01 ? h('span', { class: 'tag ' + (curRel >= firstRel ? 'ok' : '') }, `${curRel >= firstRel ? '+' : '−'}${Math.abs(curRel - firstRel).toFixed(2)}× in this view`) : null) : null,
    sessions.length > 1
      ? chart({ n: sessions.length, w: 640, h: 220, lines: [{ values: vals, color: 'var(--primary)', endDot: true }], dots: [{ values: vals, color: 'var(--primary)' }],
          xLabels: dateTicks(sessions.map(s => s.date), Math.min(4, sessions.length)), yFormat: rel ? (v) => `${(+v).toFixed(2)}×` : fmt0,
          label: rel ? `${ex.name} as a multiple of bodyweight by session` : `Estimated one-rep max for ${ex.name} by session` })
      : h('p', { class: 'note' }, 'Log this exercise in two or more sessions to see a trend.'),
    next && nowBw ? h('p', { class: 'small', style: { fontWeight: 600 } }, `Next marker: ${next}× bodyweight, ${liftDisplay(next * nowBw)} ${wUnit()} at today's trend weight (${liftDisplay(Math.max(0, next * nowBw - cur))} ${wUnit()} to go).`) : null,
    h('p', { class: 'note small' }, rel ? 'Your best straight working set each session (Epley), divided by your trend weight that day.' : 'Estimated from your best straight working set each session (Epley formula).'));
}

/**
 * A completed working set that beats your best: a higher estimated max, or more reps at that weight or heavier.
 * Shows a banner (with a buzz) and remembers it for the recap. Earlier sets in this workout count as history.
 */
async function checkRecord(w, ex, s, save) {
  const g = state.settings?.game;
  if (g && (g.on === false || g.record_alerts === false)) return;
  if (s.warmup || ex.type || !['lift', 'olympic'].includes(ex.kind || 'lift')) return;
  const kg = fromDisplayW(s.weight), reps = parseInt(s.reps, 10);
  if (!(kg > 0 && reps > 0)) return;
  const hist = await history(ex.exercise_id);
  const past = hist.flatMap(x => x.sets.filter(y => !y.warmup && !y.round_no && y.weight_kg > 0 && y.reps > 0).map(y => ({ kg: y.weight_kg, reps: y.reps, date: x.date })));
  if (!past.length) return; // a first session sets the baseline, not a record
  const here = ex.sets.filter(y => y !== s && y.done && !y.warmup).map(y => ({ kg: fromDisplayW(y.weight), reps: parseInt(y.reps, 10) })).filter(y => y.kg > 0 && y.reps > 0);
  const all = [...past, ...here];
  const best = Math.max(...all.map(y => e1rm(y.kg, y.reps)));
  const bestAt = all.filter(y => y.kg >= kg - 0.01);
  const mostReps = bestAt.length ? Math.max(...bestAt.map(y => y.reps)) : 0;
  const e = e1rm(kg, reps);
  let text = null;
  if (e > best + 0.05) {
    const prev = past.filter(y => e1rm(y.kg, y.reps) >= best - 0.05).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    text = { title: `${ex.name} e1RM ${liftDisplay(e)} ${wUnit()}`, sub: `Was ${liftDisplay(best)}${prev ? ` on ${shortDate(prev.date).split(', ').slice(1).join(', ')}` : ''} · ${liftDisplay(kg)} × ${reps}` };
  } else if (mostReps && reps > mostReps) {
    text = { title: `${ex.name}: ${reps} reps at ${liftDisplay(kg)} ${wUnit()}`, sub: `Your most at that weight (was ${mostReps})` };
  }
  if (!text) return;
  s.rec = true;
  w.recs = [...(w.recs || []).filter(r => r.exercise_id !== ex.exercise_id || r.title !== text.title), { exercise_id: ex.exercise_id, ...text }];
  save();
  showRecordBanner(text);
}

function showRecordBanner({ title, sub }) {
  document.querySelectorAll('.rec-banner').forEach(x => x.remove());
  const el = h('div', { class: 'rec-banner', role: 'status' },
    h('span', { class: 'rec-ic', 'aria-hidden': 'true' }, icon('trophy', 22)),
    h('span', { class: 'rec-text' }, h('span', { class: 'rec-kicker' }, 'NEW BEST'), h('b', null, title), h('span', null, sub)),
    h('button', { class: 'icon-btn', 'aria-label': 'Dismiss', onclick: () => el.remove() }, icon('close', 18)));
  document.body.append(el);
  try { navigator.vibrate?.([60, 40, 60]); } catch {}
  setTimeout(() => el.remove(), 6000);
}

/** After saving: records, compared with last time, this week's lifting challenge and any new milestone. */
async function showRecap(id) {
  let info = null;
  try { info = JSON.parse(sessionStorage.getItem('ff_recap') || 'null'); sessionStorage.removeItem('ff_recap'); } catch {}
  if (!info || info.id !== id) return;
  const [game, ms] = await Promise.all([get('game').catch(() => null), get('milestones').catch(() => null)]);
  const fresh = (ms?.milestones || []).filter(m => m.earned && m.seen === false);
  const lift = game?.state?.week?.items?.find(it => it.metric === 'workouts');
  if (!info.recs.length && !fresh.length && !lift) return;
  if (fresh.length) post('milestones/seen', {}).catch(() => {});
  const sh = openSheet({
    title: `${info.name} done`,
    body: h('div', { class: 'stack recap' },
      info.recs.length ? h('div', { class: 'recap-hero' }, h('span', { class: 'badge earned', style: { width: '64px', height: '64px' } }, h('span', null, icon('trophy', 28))),
        h('b', { class: 'recap-big' }, `${info.recs.length} record${info.recs.length === 1 ? '' : 's'} today`),
        h('div', { class: 'list' }, info.recs.map(r => h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, r.title), h('span', { class: 'small muted' }, r.sub)))))) : null,
      lift ? h('div', { class: 'callout' }, icon(lift.met ? 'check' : 'train', 18), h('span', { class: 'main small inline' },
        `${lift.name}: ${lift.value} of ${lift.needed}${lift.met ? ', met' : ''}. ${game.state.week.met} of ${game.state.week.total} challenges met this week.`)) : null,
      fresh.length ? h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'tiny', style: { fontWeight: 700, color: 'var(--warn-ink)' } }, 'MILESTONE'),
        ...fresh.slice(0, 3).map(m => h('a', { class: 'list-row linkish', href: `#/milestones/${encodeURIComponent(m.key)}`, onclick: () => sh.close() }, h('div', { class: 'main' }, h('span', { class: 'title' }, m.name))))) : null,
      h('button', { class: 'btn primary block', onclick: () => sh.close() }, 'Done')),
  });
}

/** One session in a move's history: straight sets, circuit rounds, or both, tagged. */
function sessionRow(x, straightText) {
  const circ = circuitLine(x);
  return h('a', { class: 'list-row', href: `#/train/${x.workout_id}`, style: { textDecoration: 'none', color: 'inherit' } },
    h('div', { class: 'main' },
      h('span', { class: 'title' }, `${relDay(x.date)}${x.workout ? ` · ${x.workout}` : ''}`),
      straightText ? h('span', { class: 'small muted' }, straightText) : null,
      circ ? h('span', { class: 'small muted' }, circ) : null),
    h('span', { class: 'tag ' + (circ ? 'kcal' : 'primary') }, circ ? 'Circuit' : 'Sets'));
}

/** History for an exercise held for time: longest hold, best session, time held lately, heaviest added weight. */
function renderTimedExercise(root, ex, hist, extra = []) {
  const work = (x) => x.sets.filter(s => !s.warmup && s.duration_s && !s.round_no);
  const sessions = [...hist].reverse().filter(x => work(x).length);
  const longest = sessions.map(x => Math.max(...work(x).map(s => s.duration_s)));
  const weighted = sessions.map(x => work(x).some(s => s.weight_kg));
  const total = (x) => work(x).reduce((a, s) => a + s.duration_s, 0);
  const all = hist.flatMap(work);
  const best = all.length ? Math.max(...all.map(s => s.duration_s)) : null;
  const bestSession = hist.length ? Math.max(0, ...hist.map(total)) : 0;
  const since = shiftDate(-30);
  const recent = hist.filter(x => x.date >= since).reduce((a, x) => a + total(x), 0);
  const heavy = all.filter(s => s.weight_kg).sort((a, b) => b.weight_kg - a.weight_kg || b.duration_s - a.duration_s)[0] || null;
  const stat = (v, l) => h('div', { class: 'stat' }, h('span', { class: 'num' }, v), h('span', { class: 'label' }, l));
  root.replaceChildren(
    pageHead([ex.muscle, ex.equipment].filter(Boolean).join(', ') || 'Exercise', ex.name, [
      ex.id ? h('button', { class: 'btn sm ghost', onclick: () => editExercise(ex, () => { exercisesCache = null; location.hash = '#/train'; }) }, 'Edit') : null]),
    h('div', { class: 'stack' },
      h('section', { class: 'card', 'aria-label': 'Records', style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '14px 8px' } },
        stat(best ? fmtHold(best) : '-', 'longest hold'),
        stat(bestSession ? fmtHold(bestSession) : '-', 'best session total'),
        stat(fmtHold(recent), 'held, last 30 days'),
        stat(heavy ? `+${liftDisplay(heavy.weight_kg)} ${wUnit()}` : '-', heavy ? `heaviest, held ${fmtHold(heavy.duration_s)}` : 'heaviest added weight')),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-3', 'aria-label': 'Longest hold' },
          h('h2', null, 'Longest hold'),
          weighted.some(Boolean) && sessions.length > 1 ? h('p', { class: 'note small', style: { marginTop: '-4px' } }, 'Orange dots had added weight.') : null,
          sessions.length > 1
            ? chart({ n: sessions.length, w: 640, h: 220, lines: [{ values: longest, color: 'var(--primary)', endDot: !weighted.at(-1) }],
                dots: [{ values: longest.map((v, i) => (weighted[i] ? null : v)), color: 'var(--primary)' }, { values: longest.map((v, i) => (weighted[i] ? v : null)), color: '#FF914D', r: 5.5 }],
                xLabels: dateTicks(sessions.map(x => x.date), Math.min(4, sessions.length)), yFormat: (v) => fmtHold(v), yMin: 0,
                label: `Longest hold for ${ex.name} by session` })
            : h('p', { class: 'note' }, 'Log this exercise in two or more sessions to see a trend.')),
        h('section', { class: 'card grow-2', 'aria-label': 'Sessions' },
          h('h2', null, 'Sessions'),
          hist.length ? h('div', { class: 'list' }, hist.slice(0, 30).map(x => sessionRow(x, work(x).map(s => `${s.side ? `${s.side} ` : ''}${holdText(s)}`).join(' · '))))
            : h('p', { class: 'note' }, 'Not logged yet.'))),
      ...extra));
}

/** History for any other exercise: the best of its main measure each session, and every session's sets. */
function renderGenericExercise(root, ex, hist, extra = []) {
  const m = measuresOf(ex), load = loadOf(ex);
  const work = (x) => x.sets.filter(s => !s.warmup && !s.round_no);
  // What "better" means for this exercise, per set.
  const score = (s) => {
    if (m.includes('rounds')) return s.rounds;
    if (m.includes('height')) return s.height_cm == null ? null : toHeightNum(s.height_cm);
    if (m.includes('calories')) return s.kcal && s.duration_s ? s.kcal / (s.duration_s / 60) : s.kcal;
    if (m.includes('distance') && m.includes('time')) return s.distance_m && s.duration_s ? s.distance_m / s.duration_s * 60 : null;
    if (m.includes('distance')) return s.distance_m;
    if (load === 'assisted') return s.weight_kg == null ? null : -toDisplayW(s.weight_kg);
    if (load === 'band') return bandScore(s.band, s.reps);
    if (load === 'machine') return s.level;
    if (m.includes('time')) return s.duration_s;
    return s.reps;
  };
  const what = m.includes('rounds') ? 'Most rounds' : m.includes('height') ? `Highest, ${heightUnit()}` : m.includes('calories') ? 'Calories a minute' : m.includes('distance') && m.includes('time') ? 'Metres a minute'
    : m.includes('distance') ? 'Farthest, m' : load === 'assisted' ? `Least assistance, ${wUnit()}` : load === 'band' ? 'Heaviest band (with reps)' : load === 'machine' ? 'Highest level' : m.includes('time') ? 'Longest' : 'Most reps';
  const sessions = [...hist].reverse().filter(x => work(x).length);
  const best = sessions.map(x => { const v = work(x).map(score).filter(v => v != null); return v.length ? Math.max(...v) : null; });
  root.replaceChildren(
    pageHead([ex.category, ex.muscle, LOAD_NAME[load]].filter(Boolean).join(', '), ex.name, [
      h('button', { class: 'btn sm ghost', onclick: () => editExercise(ex, () => { exercisesCache = null; location.hash = '#/train'; }) }, 'Edit')]),
    h('div', { class: 'row' },
      h('section', { class: 'card grow-3', 'aria-label': what },
        h('h2', null, what),
        sessions.length > 1 && load !== 'band'
          ? chart({ n: sessions.length, w: 640, h: 220, lines: [{ values: best.map(v => (v == null ? null : load === 'assisted' ? -v : v)), color: 'var(--primary)', endDot: true }],
              xLabels: dateTicks(sessions.map(s => s.date), Math.min(4, sessions.length)), yFormat: (v) => (m.includes('time') && m.length === 1 ? fmtHold(v) : fmt0(v)), label: `${what} for ${ex.name} by session` })
          : h('p', { class: 'note' }, load === 'band' ? 'Each step up is a heavier band. Your sessions are listed here.' : 'Log this exercise in two or more sessions to see a trend.')),
      h('section', { class: 'card grow-2', 'aria-label': 'Sessions' },
        h('h2', null, 'Sessions'),
        hist.length ? h('div', { class: 'list' }, hist.slice(0, 30).map(x => sessionRow(x, work(x).map(s => setText(ex, s)).join(' · '))))
          : h('p', { class: 'note' }, 'Not logged yet.'))),
    ...extra.map(e => h('div', { style: { marginTop: '12px' } }, e)));
}
const toHeightNum = (cm) => (imperial() ? cm / 2.54 : cm);
function bandScore(band, reps) {
  const order = (state.settings?.bands || []).map(b => b.name.toLowerCase());
  if (!band) return null;
  const parts = band.split(/\s*\+\s*/).map(p => order.indexOf(p.toLowerCase())).filter(i => i >= 0);
  return parts.length ? parts.reduce((a, i) => a + (i + 1) * 100, 0) + (reps || 0) / 100 : null;
}

const ZONE_C = ['var(--rule)', 'var(--soft-primary)', 'var(--primary)', 'var(--kcal)', 'var(--red)'];
/** A saved workout's Output, load, volumes, heart rate zones, muscles, effort spread and records. */
function workoutSummary(m) {
  const stat = (v, l) => h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '22px' } }, v), h('span', { class: 'label' }, l));
  const zt = (m.zones || []).reduce((a, b) => a + b, 0);
  const effMax = Math.max(1, ...m.efforts);
  const musc = Object.entries(m.muscles || {});
  return h('div', { class: 'stack' },
    h('section', { class: 'card', 'aria-label': 'Output' },
      h('a', { class: 'out-mini', href: '#/train/output', style: { border: 0, padding: 0 } },
        h('span', { class: 'out-ring', style: { width: '64px', height: '64px' }, role: 'img', 'aria-label': `Output ${m.output}` },
          h('svg', { viewBox: '0 0 168 168', 'aria-hidden': 'true' }, h('circle', { cx: 84, cy: 84, r: 70, fill: 'none', stroke: 'var(--output-3)', 'stroke-width': 18 }),
            h('circle', { cx: 84, cy: 84, r: 70, fill: 'none', stroke: 'var(--output)', 'stroke-width': 18, 'stroke-linecap': 'round', 'stroke-dasharray': `${(440 * Math.min(1, m.output / 21)).toFixed(1)} 440`, transform: 'rotate(-90 84 84)' })),
          h('span', { class: 'out-num' }, h('b', { style: { fontSize: '20px' } }, fmt1(m.output)))),
        h('span', { class: 'main' }, h('span', { class: 'title', style: { fontWeight: 600 } }, `Output ${fmt1(m.output)}, ${m.band}`),
          h('span', { class: 'small muted' }, { hr_sets: 'From heart rate and your sets', hr: 'From heart rate', whoop_sets: 'From WHOOP heart rate zones and your sets', whoop: 'From WHOOP heart rate zones', sets: 'From your sets and effort', effort: 'From effort and minutes' }[m.source])),
        icon('right', 18)),
      h('div', { class: 'grid-3', style: { borderTop: '1px solid var(--rule)', paddingTop: '12px', rowGap: '12px' } },
        stat(`${m.minutes} min`, 'time'), stat(m.effort ?? '-', 'effort'), stat(fmt0(m.srpe), 'load'),
        stat(m.working_sets, 'working sets'), m.volume_kg ? stat(fmt0(toDisplayW(m.volume_kg)), `${wUnit()} weight volume`) : null,
        m.bw_volume_kg ? stat(fmt0(toDisplayW(m.bw_volume_kg)), `${wUnit()} bodyweight volume`) : null)),
    zt ? h('section', { class: 'card', 'aria-label': 'Heart rate zones' },
      h('div', { class: 'card-head' }, h('h2', null, 'Heart rate'), h('span', { class: 'small muted' }, m.avg_hr ? `avg ${m.avg_hr} bpm` : '')),
      h('div', { class: 'zone-bar', role: 'img', 'aria-label': m.zones.map((z, i) => `zone ${i + 1} ${z} min`).join(', ') }, m.zones.map((z, i) => h('span', { style: { width: `${(z / zt) * 100}%`, background: ZONE_C[i] } }))),
      h('div', { class: 'legend' }, m.zones.map((z, i) => h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: ZONE_C[i] } }), `Z${i + 1} ${z}m`)))) : null,
    musc.length ? h('section', { class: 'card', 'aria-label': 'Muscles worked' },
      h('div', { class: 'card-head' }, h('h2', null, 'Muscles worked'), h('a', { class: 'small', href: '#/train/muscles' }, 'This week')),
      h('div', { class: 'chips' }, musc.map(([k, v]) => h('span', { class: 'chip', 'aria-pressed': String(v >= 3) }, `${k} ${fmt1(v).replace('.0', '')}`)))) : null,
    m.efforts.some(Boolean) ? h('section', { class: 'card', 'aria-label': 'Set effort' },
      h('div', { class: 'card-head' }, h('h2', null, 'Set effort'), h('span', { class: 'small muted' }, `${m.efforts.slice(6, 9).reduce((a, b) => a + b, 0)} of ${m.efforts.reduce((a, b) => a + b, 0)} at 7 to 9`)),
      h('div', { class: 'mini-bars', style: { gridTemplateColumns: 'repeat(10, minmax(0, 1fr))', height: '80px' }, role: 'img', 'aria-label': m.efforts.map((v, i) => `${i + 1}: ${v}`).join(', ') },
        m.efforts.map((v, i) => h('span', { class: 'mb' }, h('span', { class: 'mb-stack' }, h('span', { style: { height: `${(v / effMax) * 56}px`, background: i >= 6 && i <= 8 ? 'var(--primary)' : 'var(--soft-primary)' } })), h('span', { class: 'tiny muted' }, String(i + 1)))))) : null,
    m.records.length ? h('section', { class: 'card', 'aria-label': 'Records', style: { gap: '6px' } },
      h('h2', null, 'Records'),
      ...m.records.map(r => h('div', { class: 'kv' }, h('span', null, `${r.name}, ${r.what.toLowerCase()}`),
        h('span', { style: { fontWeight: 600 } }, r.kind === 'kg' ? `${liftDisplay(r.v)} ${wUnit()}` : r.kind === 'height' ? `${toHeightNum(r.v).toFixed(0)} ${heightUnit()}` : `${r.v} reps`)))) : null);
}
