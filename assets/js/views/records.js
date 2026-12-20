// Train > Records: the best of every kind, from lifts to bands, holds, sleds, jumps, rounds and runs.
import { h, shortDate } from '../ui.js';
import { get } from '../api.js';
import { loadSummary, liftDisplay, wUnit, trendKgOn } from '../store.js';
import { pageHead, loading } from '../components.js';
import { fmtHold } from '../hold.js';
import { toHeight, heightUnit } from '../exmodel.js';
import { fmtDist, fmtPace } from './cardio.js';

let filter = 'All';

/** A record's value in your units. Exported for tests. */
export function recordValue(v) {
  switch (v.kind) {
    case 'kg': return `${liftDisplay(v.v)} ${wUnit()}${v.per_hand ? ' each' : ''}`;
    case 'reps': return `${v.v} rep${v.v === 1 ? '' : 's'}${v.added_kg ? ` at +${liftDisplay(v.added_kg)} ${wUnit()}` : ''}${v.kg ? ` at ${liftDisplay(v.kg)} ${wUnit()}` : ''}${v.equipment ? `, ${v.equipment.toLowerCase()}` : ''}`;
    case 'band': return v.v;
    case 'time': return `${fmtHold(v.v)}${v.kg ? ` at ${liftDisplay(v.kg)} ${wUnit()}` : ''}`;
    case 'height': return `${toHeight(v.v)} ${heightUnit()}`;
    case 'distance_m': return `${(Math.round(v.v * 100) / 100)} m`;
    case 'distance': return fmtDist(v.v);
    case 'pace': return fmtPace(v.activity, 1000, v.v) || '-';
    case 'split500': return `${fmtHold(Math.floor(v.v))}.${Math.round((v.v % 1) * 10)}`;
    case 'calmin': return `${v.v} cal/min`;
    case 'kcal': return `${Math.round(v.v)} cal`;
    case 'level': return `Level ${v.v}`;
    case 'count': return `${v.v} round${v.v === 1 ? '' : 's'}`;
    default: return String(v.v);
  }
}

/** A strength record as a multiple of trend weight on the day it was set. */
function ratioOf(r) {
  if (r.value.ratio) return r.value.ratio;
  if (r.value.kind !== 'kg' || r.value.per_hand) return null;
  const bw = trendKgOn(r.date);
  return bw ? r.value.v / bw : null;
}

export async function render(root) {
  root.replaceChildren(loading());
  await loadSummary();
  const { records, filters } = await get('training/records');
  const draw = () => {
    const present = filters.filter(f => records.some(r => r.filter === f));
    const shown = records.filter(r => filter === 'All' || r.filter === filter);
    root.replaceChildren(
      pageHead('Train', 'Records'),
      h('div', { class: 'stack', style: { maxWidth: '760px' } },
        h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Filter records' },
          ['All', ...present].map(f => h('button', { class: 'chip', 'aria-pressed': String(filter === f), onclick: () => { filter = f; draw(); } }, f))),
        h('section', { class: 'card', 'aria-label': 'Records', style: { gap: 0 } },
          shown.length ? h('div', { class: 'list' }, shown.map(r => h(r.exercise_id ? 'a' : 'div', { class: 'list-row record-row' + (r.exercise_id ? ' linkish' : ''), href: r.exercise_id ? `#/train/exercise/${r.exercise_id}` : null },
            h('div', { class: 'main' }, h('span', { class: 'title' }, r.name), h('span', { class: 'small muted' }, `${r.what}, ${shortDate(r.date).split(', ').slice(1).join(', ')}`)),
            h('span', { class: 'tag' }, r.tag),
            h('span', { class: 'num rec-val' }, recordValue(r.value), ratioOf(r) ? h('span', { class: 'tiny muted', style: { display: 'block', fontFamily: 'var(--body)', fontWeight: 500 } }, `${ratioOf(r).toFixed(2)}× bodyweight`) : null))))
            : h('p', { class: 'note' }, 'Log workouts and cardio and your records show up here.'))));
  };
  draw();
}
