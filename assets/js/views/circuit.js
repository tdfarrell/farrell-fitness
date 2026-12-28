// Circuits: a timed block (rounds with rest, EMOM, AMRAP or for time) that records each move's reps (or time,
// calories, metres) in every round, with one weight and the equipment. Each round of each move saves as a normal
// set (with its round number and equipment), so the move's history, volume and muscles include it.
// This module has the setup sheet, the logger card (one round at a time), the between-rounds entry panel for
// the round timer, and the circuit history screen (#/train/circuit/<id>).
import { h, icon, fmt0, shortDate, relDay, relDayLc, openSheet, toast } from '../ui.js';
import { get } from '../api.js';
import { liftDisplay, fromDisplayW, toDisplayW, wUnit } from '../store.js';
import { pageHead, loading } from '../components.js';
import { chart, dateTicks } from '../charts.js';
import { gripHandle, makeSortable } from '../sortable.js';
import { fmtHold, parseHold } from '../hold.js';
import { measuresOf, EQUIPMENT_ALL } from '../exmodel.js';

export const CIRCUIT_FORMATS = [['stations', 'Time per move'], ['intervals', 'Rounds with rest'], ['emom', 'EMOM'], ['amrap', 'AMRAP'], ['fortime', 'For time']];
const EQUIP_CHIPS = ['Kettlebell', 'Dumbbell', 'Weight plate', 'Barbell', 'Resistance band', 'Medicine ball', 'Sandbag', 'Bodyweight'];
const UNIT_WORD = { reps: 'reps', s: 'seconds', cal: 'calories', m: 'metres' };

/** What a move records in each round, from how the exercise is measured. */
export const unitOf = (ex) => { const m = measuresOf(ex); return m.includes('calories') ? 'cal' : m.includes('distance') ? 'm' : m[0] === 'time' ? 's' : 'reps'; };
/** A new circuit's id: it keeps one circuit's sessions together across workouts and routine edits. */
export const newCid = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Time per move: how long this move runs, its own time or the circuit's. */
export const workFor = (b, it) => it.work_s || b.work_s || 60;
/** How many rounds the grid has: set by the format, or growing for AMRAP and for time. */
export function rowsFor(b) {
  const have = Math.max(b.grid?.length || 0, b.totals?.length || 0);
  if (b.format === 'emom') return Math.max(1, Math.round(((b.minutes || 10) * 60) / (b.every_s || 60)));
  if (b.format === 'amrap') return Math.max(1, have);
  if (b.format === 'fortime') return Math.max(b.rounds || 1, have);
  return Math.max(1, b.rounds || 1);
}
/** "5 × 1:00 / 0:15", "EMOM 10 min", "AMRAP 12:00", "5 rounds for time". */
export function timingText(b) {
  if (b.format === 'emom') return `EMOM ${b.minutes} min${b.every_s && b.every_s !== 60 ? `, every ${fmtHold(b.every_s)}` : ''}`;
  if (b.format === 'amrap') return `AMRAP ${fmtHold(b.cap_s)}`;
  if (b.format === 'fortime') return `${b.rounds || 1} round${b.rounds === 1 ? '' : 's'} for time${b.cap_s ? `, ${fmtHold(b.cap_s)} cap` : ''}`;
  if (b.format === 'stations') return `${b.rounds || 1} round${(b.rounds || 1) === 1 ? '' : 's'}, ${(b.items || []).some((it) => it.work_s) ? 'own time per move' : `${fmtHold(b.work_s)} a move`}`;
  return `${b.rounds} × ${fmtHold(b.work_s)}${b.rest_s ? ` / ${fmtHold(b.rest_s)}` : ''}`;
}
/** The weight a move uses: none with bodyweight, else the block's weight unless the move has its own. */
export const loadFor = (b, it) => (b.equipment === 'Bodyweight' ? null : b.same_load === false && it.load_kg != null ? it.load_kg : b.load_kg ?? null);
/** "Kettlebell · 35 lb" for headers and lists. */
export const gearText = (equipment, kg) => [equipment || null, kg ? `${liftDisplay(kg)} ${wUnit()}` : null].filter(Boolean).join(' · ') || 'No weight set';
/** Reps in a set time per move don't compare with the other formats, so those sessions count separately. */
const timedMoves = (x) => x?.format === 'stations';
const sameGear = (a, b) => timedMoves(a) === timedMoves(b) && (a.equipment || '') === (b.equipment || '') && Math.abs((a.load_kg || 0) - (b.load_kg || 0)) < 0.05;
const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const short = (name) => { const t = String(name || '').replace(/^(kettlebell|dumbbell|kb|db)\s+/i, '').replace(/overhead triceps extension/i, 'Tri ext').replace(/triceps? extension/i, 'Tri ext'); return t.charAt(0).toUpperCase() + t.slice(1); };
/** "35 lb kettlebell", for sentences. */
const gearWords = (equipment, kg) => [kg ? `${liftDisplay(kg)} ${wUnit()}` : null, equipment ? equipment.toLowerCase() : null].filter(Boolean).join(' ') || 'no weight';

/* ---------- history, cached per circuit ---------- */

const infoCache = new Map(); // cid -> promise
const infoData = new Map();  // cid -> {sessions, bests} once loaded
/** Past sessions of a circuit and its bests: {sessions, bests}. */
export function circuitInfo(cid, force = false) {
  if (!cid) return Promise.resolve({ sessions: [], bests: [] });
  if (force || !infoCache.has(cid)) {
    infoCache.set(cid, get('circuits/history', { cid, limit: 30 }).catch(() => ({ sessions: [], bests: [] })).then((x) => { infoData.set(cid, x); return x; }));
  }
  return infoCache.get(cid);
}
export const dropCircuitInfo = () => { infoCache.clear(); infoData.clear(); };
/** The last session of this circuit before this workout, and the best total with the same equipment and weight. */
function compare(info, b, workoutId) {
  const past = (info?.sessions || []).filter((s) => s.workout_id !== workoutId && timedMoves(s) === timedMoves(b));
  const last = past[0] || null;
  const same = past.filter((s) => sameGear(s, b));
  const best = same.length ? same.reduce((a, s) => (s.total > a.total ? s : a)) : null;
  return { last, best, lastSame: same[0] || null };
}

/* ---------- setup ---------- */

/**
 * Set up or change a circuit: name, format and timing, one weight and the equipment, the moves in order,
 * and what each round records. `pick(onPick)` opens the exercise picker. Calls onSave(block).
 */
export function circuitSheet({ block = null, pick, onSave, onRemove = null, title }) {
  const c = block ? JSON.parse(JSON.stringify(block)) : { format: 'intervals', name: '', rounds: 5, work_s: 60, rest_s: 15, minutes: 10, every_s: 60, cap_s: 720,
    track: 'per_move', equipment: 'Kettlebell', load_kg: null, same_load: true, items: [] };
  c.items ||= [];
  const f = { rounds: String(c.rounds ?? 5), work: fmtHold(c.work_s ?? 60), rest: fmtHold(c.rest_s ?? 15), moveRest: fmtHold(c.move_rest_s ?? 10), minutes: String(c.minutes ?? 10), every: String(c.every_s ?? 60),
    cap: fmtHold(c.cap_s ?? 720), load: c.load_kg != null ? String(liftDisplay(c.load_kg)) : '' };
  let ownTimes = c.items.some((it) => it.work_s); // each move has its own time
  openSheet({
    title: title || (block ? 'Edit circuit' : 'New circuit'), tall: true,
    body: (sheet) => {
      const box = h('div', { class: 'stack', style: { gap: '14px' } });
      // Leaving a time updates the summary in place: redrawing here would replace the field you just tapped into.
      const sumEl = h('p', { class: 'small muted', style: { margin: 0 } });
      const refresh = () => { sumEl.textContent = summary(); list.querySelectorAll('.circ-time').forEach((x) => { x.placeholder = fmtHold(c.work_s); }); };
      const field = (k, label, mode = 'numeric') => h('label', { class: 'field' }, label,
        h('input', { class: 'input', inputmode: mode, value: f[k], 'aria-label': label, oninput: (e) => { f[k] = e.target.value; }, onblur: refresh }));
      const timing = () => {
        if (c.format === 'stations') return [field('rounds', 'Rounds'), field('work', ownTimes ? 'Usual time' : 'Per move, m:ss'), field('moveRest', 'Switch time'), field('rest', 'Round rest')];
        if (c.format === 'emom') return [field('minutes', 'Minutes'), field('every', 'Every, seconds')];
        if (c.format === 'amrap') return [field('cap', 'Time cap, m:ss')];
        if (c.format === 'fortime') return [field('rounds', 'Rounds'), field('cap', 'Time cap, optional')];
        return [field('rounds', 'Rounds'), field('work', 'Work, m:ss'), field('rest', 'Rest, m:ss')];
      };
      const read = () => {
        c.rounds = Math.max(1, Math.min(100, parseInt(f.rounds, 10) || 1));
        c.work_s = parseHold(f.work) || 60; c.rest_s = f.rest.trim() === '' ? 0 : parseHold(f.rest) || 0;
        c.move_rest_s = f.moveRest.trim() === '' ? 0 : parseHold(f.moveRest) || 0;
        if (c.format === 'stations') c.track = 'per_move';
        c.minutes = Math.max(1, Math.min(180, parseInt(f.minutes, 10) || 10)); c.every_s = Math.max(10, Math.min(600, parseInt(f.every, 10) || 60));
        c.cap_s = f.cap.trim() === '' ? null : parseHold(f.cap) || null;
        c.load_kg = f.load.trim() === '' ? null : fromDisplayW(f.load.replace(',', '.'));
      };
      const summary = () => {
        read();
        const n = c.items.length || 'All';
        if (c.format === 'stations') {
          const m = c.items.length, work = c.items.reduce((a, it) => a + workFor(c, it), 0) * c.rounds;
          return `Each move gets its own countdown: as many reps as you can, log them, then the next move.${m ? ` ${fmtHold(work + c.rounds * (m - 1) * c.move_rest_s + (c.rounds - 1) * c.rest_s)} in all, ${fmtHold(work)} of it work.` : ''}`;
        }
        if (c.format === 'intervals') return `${n === 'All' ? 'Every move' : `All ${n} moves`}, as many reps as you can, in each ${fmtHold(c.work_s)} round. ${fmtHold(c.rounds * c.work_s)} of work, ${fmtHold(c.rounds * c.work_s + (c.rounds - 1) * c.rest_s)} with rests.`;
        if (c.format === 'emom') return 'A task at the top of every minute. Record what you did in each one.';
        if (c.format === 'amrap') return 'As many rounds as you can before the cap. Add a row for each round you finish.';
        return 'Finish the rounds as fast as you can. Record each round.';
      };
      const chipRow = (label, opts, cur, set) => h('div', { class: 'chips', role: 'radiogroup', 'aria-label': label },
        opts.map(([v, n]) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(cur === v), onclick: () => { read(); set(v); draw(); } }, n)));
      const list = h('div', { class: 'stack', style: { gap: '0' } });
      const drawMoves = () => {
        list.replaceChildren(...c.items.map((it, i) => h('div', { class: 'circ-move sort-row', 'data-key': String(i), 'data-label': it.name },
          gripHandle(it.name),
          h('span', { class: 'circ-n', 'aria-hidden': 'true' }, String(i + 1)),
          h('span', { class: 'main' }, h('span', { class: 'title' }, it.name), h('span', { class: 'tiny muted' }, UNIT_WORD[it.unit] || 'reps'),
            c.format === 'stations' && ownTimes ? h('input', { class: 'input circ-time', inputmode: 'text', value: it.work_s ? fmtHold(it.work_s) : '', placeholder: fmtHold(parseHold(f.work) || 60), 'aria-label': `${it.name} time, m:ss`,
              oninput: (e) => { it.work_s = parseHold(e.target.value) || null; }, onblur: (e) => { if (it.work_s) e.target.value = fmtHold(it.work_s); refresh(); } }) : null),
          c.same_load === false && c.equipment !== 'Bodyweight'
            ? h('input', { class: 'input circ-load', inputmode: 'decimal', value: it.load_kg != null ? String(liftDisplay(it.load_kg)) : '', placeholder: f.load || wUnit(),
                'aria-label': `${it.name} weight in ${wUnit()}`, oninput: (e) => { const v = e.target.value.trim(); it.load_kg = v === '' ? null : fromDisplayW(v.replace(',', '.')); } })
            : h('span', { class: 'small muted' }, c.equipment === 'Bodyweight' ? 'BW' : f.load ? `${f.load} ${wUnit()}` : ''),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${it.name}`, onclick: () => { c.items.splice(i, 1); draw(); } }, icon('close', 16)))));
        makeSortable(list, { onChange: (keys) => { const next = keys.map((k) => c.items[+k]); c.items.splice(0, c.items.length, ...next); draw(); } });
      };
      const draw = () => {
        drawMoves(); refresh();
        const other = !EQUIP_CHIPS.includes(c.equipment);
        box.replaceChildren(...[
          h('label', { class: 'field' }, 'Name', h('input', { class: 'input', value: c.name || '', placeholder: 'Upper Body Circuit', 'aria-label': 'Circuit name', oninput: (e) => { c.name = e.target.value; } })),
          h('section', { class: 'stack', style: { gap: '10px' }, 'aria-label': 'Format' },
            h('h3', { class: 'sheet-h' }, 'Format'),
            chipRow('Format', CIRCUIT_FORMATS, c.format, (v) => { c.format = v; }),
            h('div', { class: c.format === 'stations' ? 'grid-2' : 'grid-3' }, ...timing()),
            c.format === 'stations' ? h('label', { class: 'check-row' }, h('span', null, 'Same time for every move'),
              h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !ownTimes, onchange: (e) => { read(); ownTimes = !e.target.checked; if (!ownTimes) c.items.forEach((it) => { delete it.work_s; }); draw(); } })) : null,
            sumEl),
          h('section', { class: 'stack', style: { gap: '10px' }, 'aria-label': 'Weight and equipment' },
            h('h3', { class: 'sheet-h' }, 'Weight and equipment'),
            h('label', { class: 'check-row' }, h('span', null, 'One weight for every move'),
              h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: c.same_load !== false, onchange: (e) => { read(); c.same_load = e.target.checked; draw(); } })),
            h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Equipment' },
              EQUIP_CHIPS.map((e) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(c.equipment === e), onclick: () => { read(); c.equipment = e; draw(); } }, e === 'Resistance band' ? 'Band' : e === 'Weight plate' ? 'Plate' : e))),
            h('label', { class: 'field' }, 'Other equipment',
              h('select', { class: 'input', 'aria-label': 'Other equipment', onchange: (e) => { read(); if (e.target.value) c.equipment = e.target.value; draw(); } },
                h('option', { value: '', selected: !other }, 'Pick one…'), EQUIPMENT_ALL.filter((e) => !EQUIP_CHIPS.includes(e)).map((e) => h('option', { value: e, selected: c.equipment === e }, e)))),
            c.equipment === 'Bodyweight' ? null : h('label', { class: 'field' }, c.same_load === false ? `Usual weight, ${wUnit()}` : `Weight, ${wUnit()}`,
              h('input', { class: 'input', inputmode: 'decimal', value: f.load, 'aria-label': `Weight in ${wUnit()}`, oninput: (e) => { f.load = e.target.value; }, onblur: () => draw() })),
            h('p', { class: 'small muted', style: { margin: 0 } }, 'Progress compares sessions done with the same equipment and weight.')),
          h('section', { class: 'stack', style: { gap: '8px' }, 'aria-label': 'Moves' },
            h('h3', { class: 'sheet-h' }, `Moves, in order each round${c.items.length ? ` (${c.items.length})` : ''}`),
            list,
            h('button', { type: 'button', class: 'btn sm dashed', onclick: () => pick((ex) => { c.items.push({ exercise_id: ex.id, name: ex.name, unit: unitOf(ex) }); draw(); }) }, 'Add a move')),
          c.format === 'stations' ? null : h('section', { class: 'stack', style: { gap: '8px' }, 'aria-label': 'What to record' },
            h('h3', { class: 'sheet-h' }, 'Each round, record'),
            h('div', { class: 'grid-2', role: 'radiogroup', 'aria-label': 'What to record' },
              [['per_move', 'Reps per move', "Each move's own count"], ['total', 'Round total', 'One number a round']].map(([v, t, d]) =>
                h('button', { type: 'button', role: 'radio', class: 'load-card', 'aria-checked': String(c.track === v), onclick: () => { read(); c.track = v; draw(); } },
                  h('span', { class: 'lc-ring', 'aria-hidden': 'true' }), h('span', { class: 'main' }, h('span', { class: 'title' }, t), h('span', { class: 'tiny muted' }, d))))),
            h('p', { class: 'small muted', style: { margin: 0 } }, 'A move measured by time, calories or distance records that instead. Every round saves as normal sets, so each move\'s history and records include it.')),
          h('button', { class: 'btn primary block', onclick: () => {
            read();
            if (!c.items.length) { toast('Add at least one move', 'error'); return; }
            if (c.format !== 'stations') c.items.forEach((it) => { delete it.work_s; });
            c.cid ||= newCid();
            c.name = (c.name || '').trim() || c.items.map((i) => i.name).join(' + ').slice(0, 60);
            sheet.close(); onSave(c);
          } }, block ? 'Save circuit' : 'Add circuit'),
          onRemove ? h('button', { class: 'btn block danger', onclick: () => { sheet.close(); onRemove(); } }, 'Remove circuit') : null].filter(Boolean));
      };
      draw();
      sheet.body.append(box);
    },
  });
}

/** Change the equipment and weight for this workout only (the routine keeps its own). */
function gearSheet(b, onDone) {
  let equip = b.equipment || 'Kettlebell', load = b.load_kg != null ? String(liftDisplay(b.load_kg)) : '';
  openSheet({
    title: 'Equipment and weight',
    body: (sheet) => {
      const box = h('div', { class: 'stack', style: { gap: '12px' } });
      const draw = () => box.replaceChildren(...[
        h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Equipment' },
          EQUIP_CHIPS.map((e) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(equip === e), onclick: () => { equip = e; draw(); } }, e === 'Resistance band' ? 'Band' : e === 'Weight plate' ? 'Plate' : e))),
        equip === 'Bodyweight' ? null : h('label', { class: 'field' }, `Weight, ${wUnit()}`, h('input', { class: 'input', inputmode: 'decimal', value: load, 'aria-label': `Weight in ${wUnit()}`, oninput: (e) => { load = e.target.value; } })),
        h('button', { class: 'btn primary block', onclick: () => { b.equipment = equip; b.load_kg = equip === 'Bodyweight' || load.trim() === '' ? null : fromDisplayW(load.replace(',', '.')); sheet.close(); onDone(); } }, 'Use for this workout')].filter(Boolean));
      draw();
      sheet.body.append(box);
    },
  });
}

/* ---------- the logger card ---------- */

const rowTotal = (b, r) => (b.track === 'total' ? num(b.totals?.[r]) : (b.grid?.[r] || []).reduce((a, v) => a + (num(v) || 0), 0)) || 0;
const hasRow = (b, r) => (b.track === 'total' ? num(b.totals?.[r]) != null : (b.grid?.[r] || []).some((v) => num(v) != null));
const lastRowTotal = (last, r) => (last ? last.round_totals?.[r] ?? null : null);
const diffText = (d) => (d > 0 ? `+${fmt0(d)} vs last` : d < 0 ? `${fmt0(d)} vs last` : 'same as last');

const openRound = new WeakMap(); // block -> the round showing in its card (screen state, so it isn't saved)
const UNIT_SHORT = { reps: 'Reps', s: 'Seconds', cal: 'Calories', m: 'Metres' };
const readVal = (it, v) => (it.unit === 's' ? parseHold(String(v ?? '')) || null : num(v));

/**
 * The circuit in the live workout, one round at a time: a tab per round with its total, then every move by its
 * full name with its weight and its count for that round. Last time's numbers (or the round before's) show in
 * grey and can be filled in with one tap. Below: the round and circuit totals, and the best at this weight.
 */
export function circuitCard({ b, label, save, redraw, startTimer, timerLabel, onMenu, workoutId }) {
  const items = b.items || [];
  const rows = rowsFor(b);
  const perMove = b.track !== 'total';
  const word = b.format === 'emom' ? 'Minute' : 'Round';
  const hasLoad = b.equipment !== 'Bodyweight';
  const canAdd = ['amrap', 'fortime'].includes(b.format);
  b.grid ||= []; b.totals ||= [];
  for (let r = 0; r < rows; r++) b.grid[r] ||= items.map(() => '');
  // Last time's numbers arrive once; the card redraws when they do.
  const data = b.cid ? infoData.get(b.cid) : null;
  if (b.cid && !data) circuitInfo(b.cid).then(() => redraw());
  const { last, best, lastSame } = compare(data, b, workoutId);
  const ref = lastSame || last;
  // Opens on the round you left it on, else the first one with nothing in it.
  let cur = openRound.get(b);
  if (cur == null || cur >= rows) { cur = [...Array(rows).keys()].findIndex((r) => !hasRow(b, r)); if (cur < 0) cur = rows - 1; }
  openRound.set(b, cur);

  const gearLabel = () => { const differ = hasLoad && b.same_load === false && items.some((it) => Math.abs((loadFor(b, it) || 0) - (b.load_kg || 0)) >= 0.05);
    return `${gearText(b.equipment, b.load_kg)}${differ ? ', some moves differ' : hasLoad ? ', every move' : ''}`; };
  const gearEl = h('span', null, gearLabel());
  const gearBtn = h('button', { class: 'circ-gear', onclick: () => gearSheet(b, () => { save(); redraw(); }) }, gearEl,
    h('span', { class: 'small', style: { color: 'var(--primary)', fontWeight: 600 } }, 'Change'));
  const paintGear = () => { gearEl.textContent = gearLabel(); gearBtn.setAttribute('aria-label', `Equipment and weight: ${gearLabel()}. Change`); };

  const tabs = h('div', { class: 'circ-tabs', role: 'group', 'aria-label': `${word}s` });
  const panel = h('div', { class: 'circ-moves', role: 'group' });
  const roundLabel = h('span', { class: 'small muted' }), roundNum = h('b', { class: 'circ-grand' }), roundDiff = h('span', { class: 'circ-diff' });
  const allNum = h('b', { class: 'circ-grand' });
  const banner = h('div', { class: 'circ-banner', hidden: true });
  let tabEls = [], doneEls = [], fillBtn = null;

  const paintTotals = () => {
    let grand = 0;
    for (let r = 0; r < rows; r++) {
      const t = rowTotal(b, r), has = hasRow(b, r); grand += t;
      const tab = tabEls[r]; if (!tab) continue;
      tab.lastChild.textContent = has ? fmt0(t) : '-';
      tab.classList.toggle('has', has);
      tab.setAttribute('aria-label', `${word} ${r + 1}, ${has ? `total ${fmt0(t)}` : 'nothing logged'}`);
    }
    const has = hasRow(b, cur), t = rowTotal(b, cur), lt = lastRowTotal(ref, cur);
    roundLabel.textContent = `${word} ${cur + 1}`;
    roundNum.textContent = has ? fmt0(t) : '-';
    roundDiff.textContent = has && lt != null ? diffText(t - lt) : '';
    roundDiff.className = 'circ-diff ' + (has && lt != null ? (t > lt ? 'up' : t < lt ? 'down' : '') : '');
    allNum.textContent = fmt0(grand);
    items.forEach((it, i) => {
      if (!doneEls[i]) return;
      const vals = b.grid.slice(0, rows).map((row) => readVal(it, row?.[i])).filter((v) => v != null);
      const show = (v) => (it.unit === 's' ? fmtHold(v) : fmt0(v));
      doneEls[i].textContent = vals.length > 1 ? `${show(vals.reduce((x, v) => x + v, 0))} so far (${vals.map(show).join(', ')})` : '';
    });
    if (fillBtn) fillBtn.hidden = !blanks().length;
    const doneRows = [...Array(rows).keys()].filter((r) => hasRow(b, r));
    banner.hidden = !doneRows.length || !(lastSame || best);
    if (!banner.hidden) {
      const where = gearWords(b.equipment, b.load_kg);
      const top = best?.total || 0;
      const isBest = grand > top;
      const all = doneRows.length === rows;
      // Last time over the same rounds, so a half-done circuit compares fairly.
      const lastPart = lastSame ? doneRows.reduce((a, r) => a + (lastSame.round_totals?.[r] || 0), 0) : null;
      const d = lastPart == null ? null : grand - lastPart;
      const vs = d == null ? null : `${d > 0 ? `${fmt0(d)} more than` : d < 0 ? `${fmt0(-d)} fewer than` : 'Same as'} ${relDayLc(lastSame.date)}${all ? '' : ` over ${doneRows.length === 1 ? 'round 1' : `rounds 1 to ${doneRows.length}`}`}`;
      banner.className = 'circ-banner' + (isBest ? ' best' : '');
      banner.replaceChildren(icon(isBest ? 'trophy' : 'target', 20),
        h('span', { class: 'main' },
          h('span', { class: 'title' }, isBest ? `New best at ${where}: ${fmt0(grand)}` : `Best at ${where}: ${fmt0(top)}${all ? '' : `, ${fmt0(top - grand)} to go`}`),
          vs ? h('span', { class: 'small' }, vs) : null));
    }
  };

  /** The grey number for a field: last time's for this round, else what you did in the round before. */
  const hint = (i) => (perMove ? ref?.grid?.[cur]?.[i] ?? (cur ? readVal(items[i], b.grid[cur - 1]?.[i]) : null)
    : lastRowTotal(ref, cur) ?? (cur ? num(b.totals[cur - 1]) : null));
  const raw = (i) => (perMove ? b.grid[cur][i] : b.totals[cur]);
  const blanks = () => (perMove ? items.map((_, i) => i) : [0]).filter((i) => (raw(i) === '' || raw(i) == null) && hint(i) != null);
  const put = (i, v) => { if (perMove) b.grid[cur][i] = v; else b.totals[cur] = v; save(); paintTotals(); };

  /** Minus, a big number field, plus. An empty field steps from its grey number. */
  const counter = (it, i) => {
    const ph = hint(i), by = it.unit === 's' || it.unit === 'm' ? 5 : 1;
    const inp = h('input', { class: 'circ-num', inputmode: it.unit === 's' || !perMove ? 'numeric' : 'decimal', value: raw(i) ?? '', autocomplete: 'off',
      placeholder: ph != null ? (it.unit === 's' ? fmtHold(ph) : fmt0(ph)) : '', 'aria-label': `${it.name}, ${UNIT_SHORT[it.unit] || 'Reps'}, ${word.toLowerCase()} ${cur + 1}` });
    inp.addEventListener('input', () => put(i, !perMove ? inp.value.replace(/[^\d]/g, '') : it.unit === 's' ? inp.value : inp.value.replace(/[^\d.,]/g, '')));
    if (it.unit === 's') inp.addEventListener('blur', () => { const v = parseHold(inp.value); if (v) { inp.value = String(v); put(i, String(v)); } });
    const step = (d) => { inp.value = String(Math.max(0, (readVal(it, raw(i)) ?? hint(i) ?? 0) + d)); put(i, inp.value); };
    return h('div', { class: 'circ-f' }, h('span', { class: 'circ-lbl', 'aria-hidden': 'true' }, UNIT_SHORT[it.unit] || 'Reps'),
      h('div', { class: 'circ-step' },
        h('button', { type: 'button', 'aria-label': `${by} fewer, ${it.name}`, onclick: () => step(-by) }, icon('minus', 20)), inp,
        h('button', { type: 'button', 'aria-label': `${by} more, ${it.name}`, onclick: () => step(by) }, icon('plus', 20))));
  };
  /** A move's own weight for this workout. It covers every round; emptied, the move goes back to the circuit's weight. */
  const weight = (it) => {
    const own = b.same_load === false && it.load_kg != null;
    const inp = h('input', { class: 'circ-num', inputmode: 'decimal', autocomplete: 'off', value: own ? String(liftDisplay(it.load_kg)) : b.load_kg != null ? String(liftDisplay(b.load_kg)) : '',
      'aria-label': `${it.name}, weight in ${wUnit()}, every round` });
    inp.addEventListener('input', () => {
      if (b.same_load !== false) { b.same_load = false; items.forEach((x) => { x.load_kg = null; }); }
      const v = num(inp.value); it.load_kg = v == null ? null : fromDisplayW(String(v)); save(); paintGear();
    });
    inp.addEventListener('blur', () => { if (inp.value.trim() === '' && b.load_kg != null) inp.value = String(liftDisplay(b.load_kg)); });
    return h('div', { class: 'circ-f wt' }, h('span', { class: 'circ-lbl', 'aria-hidden': 'true' }, `Weight, ${wUnit()}`), inp);
  };

  const addRound = () => { if (perMove) b.grid.push(items.map(() => '')); else { b.totals.length = Math.max(b.totals.length, rows); b.totals.push(''); } if (b.format === 'fortime') b.rounds = Math.max(b.rounds || 1, rowsFor(b)); openRound.set(b, rows); save(); redraw(); };
  const go = (r) => { cur = r; openRound.set(b, r); draw(); };
  const draw = () => {
    doneEls = [];
    tabEls = [...Array(rows).keys()].map((r) => h('button', { type: 'button', class: 'circ-tab', 'aria-pressed': String(r === cur), onclick: () => { go(r); tabEls[r].focus({ preventScroll: true }); } },
      h('span', null, `${b.format === 'emom' ? 'Min' : 'Round'} ${r + 1}`), h('b')));
    tabs.replaceChildren(...tabEls, ...(canAdd ? [h('button', { type: 'button', class: 'circ-tab add', 'aria-label': 'Add a round', onclick: addRound }, icon('plus', 20))] : []));
    panel.setAttribute('aria-label', `${word} ${cur + 1}`);
    panel.replaceChildren(...items.map((it, i) => {
      if (perMove) doneEls[i] = h('span', { class: 'small muted' });
      return h('div', { class: 'circ-mv' },
        h('div', { class: 'circ-mv-name' }, h('span', { class: 'title' }, it.name), doneEls[i] || null),
        hasLoad || perMove ? h('div', { class: 'circ-mv-in' }, hasLoad ? weight(it) : null, perMove ? counter(it, i) : null) : null);
    }), ...(perMove ? [] : [h('div', { class: 'circ-mv' }, h('div', { class: 'circ-mv-name' }, h('span', { class: 'title' }, `${word} ${cur + 1} total`)),
      h('div', { class: 'circ-mv-in' }, counter({ name: 'All moves', unit: 'reps' }, 0)))]));
    fillBtn = h('button', { type: 'button', class: 'btn sm', onclick: () => { blanks().forEach((i) => put(i, String(hint(i)))); draw(); } }, 'Use the grey numbers');
    const next = cur < rows - 1 ? h('button', { type: 'button', class: 'btn sm', onclick: () => { go(cur + 1); tabs.scrollIntoView({ block: 'nearest' }); } }, `Go to ${word.toLowerCase()} ${cur + 2}`)
      : canAdd ? h('button', { type: 'button', class: 'btn sm dashed', onclick: addRound }, 'Add a round') : null;
    actions.replaceChildren(fillBtn, ...(next ? [next] : []));
    paintTotals();
    // Keep the open round's tab in view when there are more than fit.
    requestAnimationFrame(() => { const el = tabEls[cur]; if (el) tabs.scrollLeft = el.offsetLeft - (tabs.clientWidth - el.offsetWidth) / 2; });
  };
  const actions = h('div', { class: 'circ-acts' });
  paintGear();
  draw();
  return h('section', { class: 'card circ-card', 'aria-label': `Circuit ${label}: ${b.name || 'circuit'}` },
    h('div', { class: 'card-head', style: { alignItems: 'flex-start', flexWrap: 'nowrap' } },
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
        h('span', { class: 'block-title' }, `${label} · Circuit, ${timingText(b)}`),
        h('h2', { style: { font: '600 18px var(--body)' } }, b.name || items.map((i) => i.name).join(' + '))),
      h('button', { class: 'icon-btn', 'aria-label': `Options for circuit ${label}`, onclick: onMenu }, icon('more'))),
    gearBtn, tabs, panel, actions,
    last ? h('span', { class: 'tiny muted' }, `Grey numbers are from ${relDayLc(ref.date)}${lastSame && lastSame !== last ? ', the last time at this weight' : ''}${!lastSame ? `, at ${gearWords(last.equipment, last.load_kg)}` : ''}.`) : null,
    h('div', { class: 'circ-sum' },
      h('div', null, roundLabel, h('span', null, roundNum, ' ', roundDiff)),
      h('div', null, h('span', { class: 'small muted' }, `All ${word.toLowerCase()}s`), allNum)),
    banner,
    h('div', { class: 'grid-2' },
      h('button', { class: 'btn kcal', onclick: startTimer }, icon('timer', 18), timerLabel),
      b.cid ? h('a', { class: 'btn', href: `#/train/circuit/${b.cid}` }, 'Circuit history') : h('span')));
}

/** Opens the card on the first round that still has a blank, after the timer. */
export function showUnfinished(b) {
  const n = rowsFor(b);
  const r = [...Array(n).keys()].findIndex((x) => (b.items || []).some((_, i) => (b.grid?.[x]?.[i] ?? '') === ''));
  openRound.set(b, r < 0 ? n - 1 : r);
}

/**
 * Time per move: the count for the move that just finished, shown on the timer while the next one gets going.
 * Saves as you type or tap. Last time's number (or the round before's) shows in grey.
 */
export function moveLog({ b, round, move, save, workoutId }) {
  const it = b.items?.[move];
  if (!it) return null;
  const r = round - 1;
  b.grid ||= [];
  for (let x = 0; x <= r; x++) b.grid[x] ||= b.items.map(() => '');
  const c = compare(b.cid ? infoData.get(b.cid) : null, b, workoutId), ref = c.lastSame || c.last;
  const ph = ref?.grid?.[r]?.[move] ?? (r ? readVal(it, b.grid[r - 1]?.[move]) : null);
  return countField({ it, where: `round ${round}`, value: b.grid[r][move], hint: ph, onPut: (v) => { b.grid[r][move] = v; save(); } });
}

/** The timer's reps box: a name, minus, a number and plus. An empty box steps from its grey hint. */
export function countField({ it, where, value, hint = null, onPut }) {
  const by = it.unit === 's' || it.unit === 'm' ? 5 : 1;
  let cur = value ?? '';
  const inp = h('input', { class: 'circ-num', inputmode: 'numeric', autocomplete: 'off', value: cur, placeholder: hint != null ? fmt0(hint) : '', 'aria-label': `${it.name}, ${UNIT_SHORT[it.unit] || 'Reps'}, ${where}` });
  const put = (v) => { cur = v; onPut(v); };
  inp.addEventListener('input', () => put(it.unit === 's' ? inp.value : inp.value.replace(/[^\d.,]/g, '')));
  if (it.unit === 's') inp.addEventListener('blur', () => { const v = parseHold(inp.value); if (v) { inp.value = String(v); put(String(v)); } });
  const step = (d) => { inp.value = String(Math.max(0, (readVal(it, cur) ?? hint ?? 0) + d)); put(inp.value); };
  return h('div', { class: 'run-log-in' },
    h('div', { class: 'main' }, h('span', { class: 'tiny' }, `${UNIT_SHORT[it.unit] || 'Reps'} done, ${where}`), h('b', null, it.name)),
    h('div', { class: 'circ-step' },
      h('button', { type: 'button', 'aria-label': `${by} fewer, ${it.name}`, onclick: () => step(-by) }, icon('minus', 20)), inp,
      h('button', { type: 'button', 'aria-label': `${by} more, ${it.name}`, onclick: () => step(by) }, icon('plus', 20))));
}

/* ---------- the between-rounds panel in the round timer ---------- */

/**
 * For the round timer: during the rest after round `round` (1-based), a panel with each move's count,
 * pre-filled with last time's. Values go into the grid when you change one or tap Save round.
 */
export function entryPanel({ b, round, save, workoutId, onClose }) {
  const items = b.items || [];
  const r = round - 1;
  b.grid ||= []; b.grid[r] ||= items.map(() => '');
  const ref = (() => { const c = compare(b.cid ? infoData.get(b.cid) : null, b, workoutId); return c.lastSame || c.last; })();
  const perMove = b.track !== 'total';
  const vals = perMove ? items.map((it, i) => (b.grid[r][i] !== '' && b.grid[r][i] != null ? num(b.grid[r][i]) : ref?.grid?.[r]?.[i] ?? null))
    : [num(b.totals?.[r]) ?? ref?.round_totals?.[r] ?? null];
  const touched = perMove ? items.map((_, i) => b.grid[r][i] !== '' && b.grid[r][i] != null) : [num(b.totals?.[r]) != null];
  const totalEl = h('span', { class: 'title' }), diffEl = h('span', { class: 'small' });
  const commit = (i) => {
    if (perMove) b.grid[r][i] = vals[i] == null ? '' : String(vals[i]);
    else { b.totals ||= []; b.totals[r] = vals[0] == null ? '' : String(vals[0]); }
    touched[i] = true; save();
  };
  const paint = () => {
    const t = vals.reduce((a, v) => a + (v || 0), 0);
    totalEl.textContent = `${fmt0(t)} this round`;
    const lt = ref?.round_totals?.[r];
    diffEl.textContent = lt != null ? (t > lt ? `${fmt0(t - lt)} more than last time` : t < lt ? `${fmt0(lt - t)} fewer than last time` : 'Same as last time') : '';
    diffEl.className = 'small ' + (lt != null && t > lt ? 'up' : '');
  };
  const rowsEl = (perMove ? items : [{ name: 'Round total', unit: 'reps' }]).map((it, i) => {
    const inp = h('input', { class: 'circ-cell big', inputmode: 'numeric', value: vals[i] == null ? '' : String(vals[i]), 'aria-label': `${it.name}, round ${round}` });
    inp.addEventListener('input', () => { vals[i] = num(inp.value); commit(i); paint(); });
    const step = (d) => { vals[i] = Math.max(0, (vals[i] || 0) + d); inp.value = String(vals[i]); commit(i); paint(); };
    const lastV = perMove ? ref?.grid?.[r]?.[i] : ref?.round_totals?.[r];
    return h('div', { class: 'entry-row' },
      h('span', { class: 'main' }, h('span', { class: 'title' }, it.name), h('span', { class: 'tiny muted' }, lastV != null ? `Last time ${fmt0(lastV)}` : 'First time')),
      h('button', { class: 'icon-btn bordered', 'aria-label': `One fewer, ${it.name}`, onclick: () => step(-1) }, icon('minus')),
      inp,
      h('button', { class: 'icon-btn bordered', 'aria-label': `One more, ${it.name}`, onclick: () => step(1) }, icon('plus')));
  });
  paint();
  return h('section', { class: 'entry-panel', 'aria-label': `Round ${round} ${perMove ? 'reps' : 'total'}` },
    h('div', { class: 'entry-head' }, h('h2', null, `Round ${round} ${perMove ? 'reps' : 'total'}`), ref ? h('span', { class: 'tiny muted' }, 'last time in grey') : null),
    ...rowsEl,
    h('div', { class: 'entry-foot' }, h('span', { class: 'main' }, totalEl, diffEl),
      h('button', { class: 'btn primary', onclick: () => { vals.forEach((_, i) => { if (!touched[i]) commit(i); }); onClose?.(); } }, icon('check', 18), 'Save round')));
}

/* ---------- circuit history: #/train/circuit/<id> ---------- */

export async function renderCircuitHistory(root, cid) {
  root.replaceChildren(loading());
  const info = await circuitInfo(cid, true);
  const sessions = info.sessions || [];
  const latest = sessions[0];
  if (!latest) {
    root.replaceChildren(pageHead('Circuit', 'Circuit history'), h('section', { class: 'card' }, h('p', { class: 'note' }, 'No sessions of this circuit yet. Finish one with its rounds filled in and it shows here.')));
    return;
  }
  const keyOf = (s) => `${s.equipment || ''}|${s.load_kg == null ? '' : Math.round(s.load_kg * 100) / 100}${timedMoves(s) ? '|t' : ''}`;
  const keys = [...new Set(sessions.map(keyOf))];
  let pick = keyOf(latest);
  const draw = () => {
    const chosen = pick === 'all' ? sessions : sessions.filter((s) => keyOf(s) === pick);
    const asc = [...chosen].reverse();
    const first = asc[0], now = asc[asc.length - 1];
    const moves = (latest.items || []).map((it, i) => {
      const tot = (s) => (s.grid || []).reduce((a, row) => a + (row?.[i] || 0), 0);
      const withMove = asc.filter((s) => (s.items || []).some((x) => x.exercise_id === it.exercise_id));
      const idx = (s) => (s.items || []).findIndex((x) => x.exercise_id === it.exercise_id);
      const val = (s) => (s.grid || []).reduce((a, row) => a + (row?.[idx(s)] || 0), 0);
      return { it, first: withMove.length ? val(withMove[0]) : null, now: withMove.length ? val(withMove[withMove.length - 1]) : null, tot };
    });
    const gain = asc.length > 1 ? now.total - first.total : null;
    root.replaceChildren(
      pageHead(`Circuit · ${timingText(latest)} · ${(latest.items || []).length} moves`, latest.name || 'Circuit'),
      h('div', { class: 'row' },
        h('div', { class: 'stack grow-2' },
          h('section', { class: 'card', 'aria-label': 'Best total at each weight' },
            h('h2', null, 'Best total at each weight'),
            h('div', { class: 'list' }, (info.bests || []).map((x) => h('a', { class: 'list-row', href: `#/train/${x.workout_id}`, style: { textDecoration: 'none', color: 'inherit' } },
              h('div', { class: 'main' }, h('span', { class: 'title' }, gearText(x.equipment, x.load_kg) + (timedMoves(x) ? ', time per move' : '')), h('span', { class: 'small muted' }, `${relDay(x.date)} · ${x.sessions} session${x.sessions === 1 ? '' : 's'}`)),
              h('span', { class: 'num', style: { fontSize: '24px' } }, fmt0(x.total)))))),
          h('section', { class: 'card', 'aria-label': 'Each move' },
            h('div', { class: 'card-head' }, h('h2', null, pick === 'all' ? 'Each move' : `Each move at ${(([e, k]) => gearWords(e || null, k === '' ? null : +k))(pick.split('|'))}`),
              h('span', { class: 'small muted' }, `${UNIT_WORD[latest.items?.[0]?.unit] || 'reps'}, all rounds`)),
            h('div', { class: 'list' }, moves.map((m) => h('a', { class: 'list-row', href: `#/train/exercise/${m.it.exercise_id}`, style: { textDecoration: 'none', color: 'inherit' } },
              h('div', { class: 'main' }, h('span', { class: 'title' }, m.it.name), m.first != null && asc.length > 1 ? h('span', { class: 'small muted' }, `first ${fmt0(m.first)}`) : null),
              h('span', { style: { display: 'flex', gap: '8px', alignItems: 'baseline' } }, h('b', null, m.now == null ? '-' : fmt0(m.now)),
                m.first != null && asc.length > 1 && m.now !== m.first ? h('span', { class: 'small ' + (m.now > m.first ? 'up' : 'down') }, `${m.now > m.first ? '+' : ''}${fmt0(m.now - m.first)}`) : null)))))),
        h('div', { class: 'stack grow-3' },
          h('section', { class: 'card', 'aria-label': 'Total reps' },
            h('div', { class: 'card-head' }, h('h2', null, 'Total reps'), gain != null ? h('span', { class: 'small ' + (gain > 0 ? 'up' : gain < 0 ? 'down' : 'muted'), style: { fontWeight: 600 } }, `${gain > 0 ? '+' : ''}${fmt0(gain)} in ${asc.length} sessions`) : null),
            keys.length > 1 ? h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Which weight' },
              [...keys.map((k) => [k, gearText(...k.split('|').map((v, i) => (i === 1 ? (v === '' ? null : +v) : v || null))) + (k.endsWith('|t') ? ', time per move' : '')]), ['all', 'All']].map(([k, l]) =>
                h('button', { class: 'chip', role: 'radio', 'aria-checked': String(pick === k), onclick: () => { pick = k; draw(); } }, l))) : null,
            asc.length > 1
              ? chart({ n: asc.length, w: 640, h: 220, lines: [{ values: asc.map((s) => s.total), color: 'var(--primary)', endDot: true }], dots: [{ values: asc.map((s) => s.total), color: 'var(--primary)' }],
                  xLabels: dateTicks(asc.map((s) => s.date), Math.min(5, asc.length)), yFormat: fmt0, label: `Total reps for ${latest.name || 'this circuit'} by session` })
              : h('p', { class: 'note' }, 'Do this circuit again at the same weight to see a trend.')),
          h('section', { class: 'card', 'aria-label': 'Sessions' },
            h('h2', null, 'Sessions'),
            h('div', { class: 'list' }, chosen.map((s, i) => {
              const prev = chosen[i + 1];
              const firstAtWeight = !chosen.slice(i + 1).some((x) => sameGear(x, s));
              const isBest = (info.bests || []).some((x) => x.workout_id === s.workout_id && sameGear(x, s));
              return h('a', { class: 'list-row', href: `#/train/${s.workout_id}`, style: { textDecoration: 'none', color: 'inherit' } },
                h('div', { class: 'main' }, h('span', { class: 'title' }, `${shortDate(s.date)} · ${gearText(s.equipment, s.load_kg)}`),
                  h('span', { class: 'small muted' }, `Rounds ${(s.round_totals || []).map((v) => (v == null ? '-' : fmt0(v))).join(' · ')}`)),
                h('span', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end' } }, h('b', null, fmt0(s.total)),
                  h('span', { class: 'tiny ' + (isBest ? 'up' : 'muted') }, isBest && sessions.filter((x) => sameGear(x, s)).length > 1 ? 'Best' : firstAtWeight ? 'First at this weight'
                    : prev && sameGear(prev, s) ? `${s.total - prev.total > 0 ? '+' : ''}${fmt0(s.total - prev.total)}` : '')));
            }))))));
  };
  draw();
}

/** The rounds of a saved circuit, for the saved workout screen. */
export function savedCircuit(b, sets) {
  const items = b.items || [];
  const mine = sets.filter((s) => s.block === b.label && s.round_no);
  const n = Math.max(0, ...mine.map((s) => s.round_no), b.track === 'total' ? (b.round_totals || []).length : 0);
  const val = (s, it) => (it.unit === 's' ? s.duration_s : it.unit === 'cal' ? s.kcal : it.unit === 'm' ? s.distance_m : s.reps);
  const grid = Array.from({ length: n }, (_, r) => items.map((it) => { const s = mine.find((x) => x.round_no === r + 1 && x.exercise_id === it.exercise_id); return s ? val(s, it) : null; }));
  const totals = b.track === 'total' ? (b.round_totals || []) : grid.map((row) => row.reduce((a, v) => a + (v || 0), 0));
  const perMove = b.track !== 'total';
  const cols = perMove ? `34px repeat(${items.length}, minmax(36px, 1fr)) 54px` : '34px 1fr';
  return h('section', { class: 'card circ-card', 'aria-label': `Circuit ${b.label}` },
    h('div', { class: 'card-head', style: { alignItems: 'flex-start' } },
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
        h('span', { class: 'block-title' }, `${b.label} · Circuit, ${timingText(b)}`),
        h('h2', { style: { font: '600 18px var(--body)' } }, b.name || 'Circuit')),
      b.cid ? h('a', { class: 'btn sm ghost', href: `#/train/circuit/${b.cid}` }, 'History') : null),
    h('span', { class: 'small muted' }, gearText(b.equipment, b.load_kg)),
    n ? h('div', { class: 'circ-grid', role: 'table', 'aria-label': 'Rounds' },
      h('div', { class: 'circ-row head', role: 'row', style: { gridTemplateColumns: cols } }, h('span', { role: 'columnheader' }, 'Round'),
        ...(perMove ? items.map((it) => h('span', { role: 'columnheader', class: 'c', title: it.name }, short(it.name))) : []), h('span', { role: 'columnheader', class: 'r' }, 'Total')),
      ...grid.map((row, r) => h('div', { class: 'circ-row', role: 'row', style: { gridTemplateColumns: cols } }, h('span', { role: 'rowheader', class: 'circ-rn' }, String(r + 1)),
        ...(perMove ? row.map((v, i) => h('span', { role: 'cell', class: 'c' }, v == null ? '-' : items[i].unit === 's' ? fmtHold(v) : fmt0(v))) : []),
        h('span', { role: 'cell', class: 'r' }, h('b', null, totals[r] == null ? '-' : fmt0(totals[r]))))),
      h('div', { class: 'circ-row sum', role: 'row', style: { gridTemplateColumns: cols } }, h('span', { role: 'rowheader' }, 'All'),
        ...(perMove ? items.map((_, i) => h('span', { role: 'cell', class: 'c' }, fmt0(grid.reduce((a, row) => a + (row[i] || 0), 0)))) : []),
        h('span', { role: 'cell', class: 'r circ-grand' }, fmt0(totals.reduce((a, v) => a + (v || 0), 0)))))
      : h('p', { class: 'note' }, 'No rounds recorded.'));
}

/* ---------- a move's own history ---------- */

/** A session's circuit rounds for this move, as "35 lb · rounds of 12, 12, 11 · 35 reps". */
export function circuitLine(x) {
  const rs = (x.sets || []).filter((s) => s.round_no);
  if (!rs.length) return null;
  const kg = rs.find((s) => s.weight_kg != null)?.weight_kg ?? null;
  const v = (s) => s.reps ?? s.duration_s ?? s.kcal ?? s.distance_m ?? 0;
  const timed = rs.every((s) => s.reps == null && s.duration_s != null);
  const vals = rs.map((s) => (timed ? fmtHold(v(s)) : fmt0(v(s))));
  const total = rs.reduce((a, s) => a + v(s), 0);
  return `${[rs[0].equipment || null, kg ? `${liftDisplay(kg)} ${wUnit()}` : null].filter(Boolean).join(' ') || 'No weight'} · rounds of ${vals.join(', ')} · ${timed ? fmtHold(total) : `${fmt0(total)} ${rs[0].reps != null ? 'reps' : ''}`.trim()}`;
}

/** Equipment filter for a move done with different gear: chips, or nothing when there's one kind. */
export function equipFilter(hist, current, onPick) {
  const kinds = [...new Set(hist.flatMap((x) => x.sets.map((s) => s.equipment).filter(Boolean)))];
  if (kinds.length < 2) return null;
  return h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Equipment' },
    [...kinds, 'All'].map((k) => h('button', { class: 'chip', role: 'radio', 'aria-checked': String((current || 'All') === k), onclick: () => onPick(k === 'All' ? null : k) }, k)));
}
/** Only the sets done with this equipment (sets with none recorded stay in). */
export const byEquip = (hist, equip) => (!equip ? hist : hist.map((x) => ({ ...x, sets: x.sets.filter((s) => !s.equipment || s.equipment === equip) })).filter((x) => x.sets.length));

/**
 * Circuit rounds of one move: most reps in a round at its weight, each circuit session's total at the
 * latest equipment and weight, and where these rounds count.
 */
export function circuitMoveCard(hist, ex) {
  const sess = hist.filter((x) => x.sets.some((s) => s.round_no));
  if (!sess.length) return null;
  const rounds = sess.flatMap((x) => x.sets.filter((s) => s.round_no).map((s) => ({ ...s, date: x.date, circuit: x.circuit, workout: x.workout })));
  const val = (s) => s.reps ?? s.duration_s ?? s.kcal ?? s.distance_m ?? 0;
  const timed = rounds.every((s) => s.reps == null && s.duration_s != null);
  const best = rounds.reduce((a, s) => ((s.weight_kg || 0) * 1000 + val(s) > (a.weight_kg || 0) * 1000 + val(a) ? s : a));
  const latest = sess[0].sets.find((s) => s.round_no);
  const same = (s) => (s.equipment || '') === (latest.equipment || '') && Math.abs((s.weight_kg || 0) - (latest.weight_kg || 0)) < 0.05;
  const series = [...sess].reverse().map((x) => { const rs = x.sets.filter((s) => s.round_no && same(s)); return rs.length ? { date: x.date, total: rs.reduce((a, s) => a + val(s), 0) } : null; }).filter(Boolean);
  const where = [latest.equipment, latest.weight_kg ? `${liftDisplay(latest.weight_kg)} ${wUnit()}` : null].filter(Boolean).join(', ');
  const cid = sess.find((x) => x.circuit?.cid)?.circuit;
  return h('section', { class: 'card', 'aria-label': 'Circuit rounds' },
    h('div', { class: 'card-head' }, h('h2', null, `Circuit rounds${where ? `, ${where.toLowerCase()}` : ''}`),
      series.length > 1 ? h('span', { class: 'small ' + (series.at(-1).total >= series[0].total ? 'up' : 'down'), style: { fontWeight: 600 } }, `${timed ? fmtHold(series[0].total) : fmt0(series[0].total)} → ${timed ? fmtHold(series.at(-1).total) : fmt0(series.at(-1).total)}`) : null),
    h('div', { class: 'kv' }, h('span', null, `Most in one round${best.weight_kg ? `, ${liftDisplay(best.weight_kg)} ${wUnit()}` : ''}`), h('b', null, timed ? fmtHold(val(best)) : fmt0(val(best)))),
    series.length > 1
      ? chart({ n: series.length, w: 640, h: 180, lines: [{ values: series.map((x) => x.total), color: 'var(--primary)', endDot: true }], dots: [{ values: series.map((x) => x.total), color: 'var(--primary)' }],
          xLabels: dateTicks(series.map((x) => x.date), Math.min(5, series.length)),
          yFormat: timed ? (v) => fmtHold(v) : fmt0, yMin: 0, label: `${ex.name}: total in circuit rounds by session` })
      : null,
    h('p', { class: 'note small' }, 'Circuit rounds count toward volume, sets per muscle and rep records. Estimated one-rep max and the strength trend use straight sets only.'),
    cid?.cid ? h('a', { class: 'btn sm ghost', href: `#/train/circuit/${cid.cid}`, style: { alignSelf: 'flex-start' } }, `${cid.name || 'Circuit'} history`) : null);
}
