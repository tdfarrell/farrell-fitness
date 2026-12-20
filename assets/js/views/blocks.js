// Training blocks: a few weeks of planned progression with a deload week, and how each week changes the routines in it.
import { h, icon, fmt0, todayISO, shortDate, toast, confirmSheet } from '../ui.js';
import { get, post } from '../api.js';
import { liftDisplay, fromDisplayW, wUnit, imperial } from '../store.js';
import { pageHead, loading } from '../components.js';
import { addDays } from '../tdee.js';
import { weekStart } from '../stats.js';

const md = (iso) => shortDate(iso).split(', ').slice(1).join(', ');
const PHASE = { build: 'Build', peak: 'Peak', deload: 'Deload' };

export async function render(root, params) {
  if (params[0] === 'new' || params[0] === 'edit') return renderSetup(root, params[0] === 'edit' ? +params[1] : null);
  root.replaceChildren(loading());
  const [{ active, blocks }, { routines }] = await Promise.all([get('blocks'), get('routines')]);
  const names = Object.fromEntries(routines.map(r => [r.id, r.name]));
  const past = blocks.filter(b => !active || b.id !== active.id);
  if (!active) {
    root.replaceChildren(pageHead('Train', 'Training blocks'),
      h('div', { class: 'stack', style: { maxWidth: '720px' } },
        h('section', { class: 'card' }, h('h2', null, 'No block running'),
          h('p', { class: 'note' }, 'A block is 4 to 6 weeks of steady progression with a lighter deload week built in. Each week adds a little weight (and optionally a set) to the working sets of the routines you pick.'),
          h('a', { class: 'btn primary', href: '#/train/blocks/new', style: { alignSelf: 'flex-start' } }, icon('plus', 18), 'Plan a block')),
        past.length ? pastCard(past) : null));
    return;
  }
  const now = active.now;
  const seg = h('div', { class: 'block-weeks', role: 'img', 'aria-label': `Week ${now.week} of ${active.weeks}, ${PHASE[now.phase]}` },
    active.plan.map(w => h('div', { class: 'block-week ' + (w.week < now.week ? 'done' : w.week === now.week ? 'now' : '') + (w.phase === 'deload' ? ' deload' : '') },
      h('b', null, `W${w.week}`), h('span', null, PHASE[w.phase]))));
  const changes = (w) => [w.weight_pct ? `${w.weight_pct > 0 ? '+' : '−'}${Math.abs(w.weight_pct)}% weight` : 'base weights', w.extra_sets ? `+${w.extra_sets} set${w.extra_sets > 1 ? 's' : ''}` : null, w.set_factor < 1 ? 'about 40% fewer sets' : null].filter(Boolean).join(', ');
  const deloadAt = active.plan.find(w => w.phase === 'deload' && w.week >= now.week);
  const sug = active.suggest_early;
  root.replaceChildren(
    pageHead(`Train · Block`, active.name, [h('a', { class: 'btn sm ghost', href: `#/train/blocks/edit/${active.id}` }, 'Edit')]),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Block progress' },
        h('div', { class: 'card-head' }, h('h2', null, `Week ${now.week} of ${active.weeks}: ${PHASE[now.phase]}`), h('span', { class: 'small muted' }, `${md(active.start_date)} to ${md(active.end_date)}`)),
        seg,
        h('p', { class: 'note' }, now.phase === 'deload' ? `Deload week: ${changes(now)}. Effort around 5–6.`
          : `This week: ${changes(now)} on the working sets of ${active.routine_ids.map(id => names[id]).filter(Boolean).join(', ') || 'your block routines'}.${deloadAt ? ` Deload starts ${md(deloadAt.week_start)}.` : ''}`)),
      sug ? h('section', { class: 'card warn-card', 'aria-label': 'Deload early?' },
        h('h2', null, 'Deload early?'),
        h('p', null, `Your training load is up ${sug.load_change_pct}% on the week before and WHOOP recovery has averaged ${sug.recovery_avg}% for ${sug.days} days.`),
        h('div', { class: 'row', style: { gap: '8px' } },
          h('button', { class: 'btn', onclick: async () => { await post('blocks/deload_now', {}); toast('Deload starts today'); render(root, []); } }, 'Start deload now'),
          h('button', { class: 'btn ghost', onclick: (e) => e.target.closest('section').remove() }, 'Keep the plan'))) : null,
      h('section', { class: 'card', 'aria-label': 'Week by week' },
        h('h2', null, 'How each week changes'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
          h('thead', null, h('tr', null, ['Week', 'Phase', 'Weight', 'Sets'].map((t, i) => h('th', { scope: 'col', class: i > 1 ? 'r' : '' }, t)))),
          h('tbody', null, active.plan.map(w => h('tr', { class: w.week === now.week ? 'hl' : '' },
            h('td', null, `${w.week}${w.week === now.week ? ' (now)' : ''}`), h('td', null, PHASE[w.phase]),
            h('td', { class: 'r' }, w.weight_pct ? `${w.weight_pct > 0 ? '+' : '−'}${Math.abs(w.weight_pct)}%` : 'Base'),
            h('td', { class: 'r' }, w.set_factor < 1 ? '−40%' : w.extra_sets ? `+${w.extra_sets}` : 'Base')))))),
        h('p', { class: 'small muted' }, `Weights start from each routine's planned sets and round to the nearest ${imperial() ? '2.5 lb' : '1.25 kg'}. Sets stop at ${active.max_sets} per exercise.`)),
      h('div', { class: 'row', style: { gap: '8px' } },
        now.phase !== 'deload' ? h('button', { class: 'btn', onclick: async () => {
          if (!(await confirmSheet('Deload now?', 'The rest of this week becomes a deload week.', 'Start deload'))) return;
          await post('blocks/deload_now', {}); render(root, []);
        } }, 'Deload now') : null,
        h('button', { class: 'btn ghost', onclick: async () => {
          if (!(await confirmSheet('End this block?', 'Routines go back to their planned sets.', 'End block'))) return;
          await post('blocks/end', { id: active.id }); render(root, []);
        } }, 'End block'),
        h('a', { class: 'btn ghost', href: '#/train/blocks/new' }, 'Plan the next block')),
      past.length ? pastCard(past) : null));
}

function pastCard(list) {
  return h('section', { class: 'card', 'aria-label': 'Past blocks' }, h('h2', null, 'Past blocks'),
    h('div', { class: 'list' }, list.slice(0, 8).map(b => h('div', { class: 'list-row' },
      h('div', { class: 'main' }, h('span', { class: 'title' }, b.name), h('span', { class: 'small muted' }, `${md(b.start_date)} to ${md(b.ended_on || b.end_date)} · ${b.weeks} weeks`))))));
}

async function renderSetup(root, id) {
  root.replaceChildren(loading());
  const [{ blocks }, { routines }] = await Promise.all([get('blocks'), get('routines')]);
  const b = blocks.find(x => x.id === id) || null;
  const nextMon = weekStart(addDays(todayISO(), 7));
  const thisMon = weekStart(todayISO());
  const name = h('input', { class: 'input', value: b?.name || 'Strength block', maxlength: 120, 'aria-label': 'Name' });
  const start = h('input', { class: 'input', type: 'date', value: b?.start_date || (todayISO() === thisMon ? thisMon : nextMon), 'aria-label': 'Starts' });
  const weeks = h('select', { class: 'input', 'aria-label': 'Weeks' }, [4, 5, 6, 7, 8].map(n => h('option', { value: n, selected: (b?.weeks || 5) === n }, `${n} weeks`)));
  const deload = h('select', { class: 'input', 'aria-label': 'Deload week' }, [['last', 'The last week'], ['every4', 'Every 4th week'], ['none', 'No deload']].map(([v, l]) => h('option', { value: v, selected: (b?.deload || 'last') === v }, l)));
  let style = b?.deload_style || 'both';
  const styleRow = h('div', { class: 'list' });
  const drawStyle = () => styleRow.replaceChildren(...[['sets', 'Fewer sets', 'About 40% fewer sets, same weights'], ['weight', 'Lighter weights', 'Same sets, weights 10% lighter'], ['both', 'Both', 'Fewer sets and lighter. The most common choice.']].map(([v, l, d]) =>
    h('label', { class: 'check-row' }, h('input', { type: 'radio', name: 'dstyle', checked: style === v, onchange: () => { style = v; } }), h('span', null, h('span', { style: { fontWeight: 600 } }, l), h('br'), h('span', { class: 'tiny muted' }, d)))));
  drawStyle();
  const pct = h('select', { class: 'input', 'aria-label': 'Weight each week' }, [0, 1, 2.5, 5].map(v => h('option', { value: v, selected: (b?.add_pct ?? 2.5) === v }, v ? `+${v}% a week` : 'No weight change')));
  const sets = h('select', { class: 'input', 'aria-label': 'Sets each week' }, [[0, 'Same sets'], [1, '+1 set a week']].map(([v, l]) => h('option', { value: v, selected: (b?.add_sets ?? 0) === v }, l)));
  const maxSets = h('input', { class: 'input', inputmode: 'numeric', value: String(b?.max_sets ?? 5), 'aria-label': 'Most sets per exercise' });
  const early = h('input', { type: 'checkbox', checked: b ? b.early : true });
  const picked = new Set(b?.routine_ids || routines.map(r => r.id));
  root.replaceChildren(
    pageHead('Train · Blocks', b ? 'Edit block' : 'Plan a block'),
    h('form', { class: 'stack', style: { maxWidth: '640px' }, onsubmit: async (e) => {
      e.preventDefault();
      if (!picked.size) { toast('Pick at least one routine', 'error'); return; }
      try {
        await post('blocks/save', { id: b?.id, name: name.value, start_date: start.value, weeks: +weeks.value, deload: deload.value, deload_style: style,
          add_pct: +pct.value, add_sets: +sets.value, max_sets: +maxSets.value || 5, early: early.checked, routine_ids: [...picked] });
        toast(b ? 'Block saved' : 'Block planned'); location.hash = '#/train/blocks';
      } catch (err) { toast(err.message, 'error'); }
    } },
      h('section', { class: 'card' }, h('label', { class: 'field' }, 'Name', name),
        h('div', { class: 'grid-2' }, h('label', { class: 'field' }, 'Starts', start), h('label', { class: 'field' }, 'Length', weeks))),
      h('section', { class: 'card' }, h('h2', null, 'Deload week'), h('label', { class: 'field' }, 'When', deload), styleRow),
      h('section', { class: 'card' }, h('h2', null, 'Each week, add'), h('p', { class: 'small muted' }, 'Applied to the working sets of every exercise in the block routines.'),
        h('div', { class: 'grid-2' }, h('label', { class: 'field' }, 'Weight', pct), h('label', { class: 'field' }, 'Sets', sets)),
        h('label', { class: 'field' }, 'Most sets per exercise', maxSets),
        h('label', { class: 'check-row' }, early, h('span', null, h('span', { style: { fontWeight: 600 } }, 'Suggest an early deload'), h('br'), h('span', { class: 'tiny muted' }, 'When load jumps 30% or more and recovery stays under 50%')))),
      h('section', { class: 'card' }, h('h2', null, 'Routines in this block'),
        routines.length ? routines.map(r => h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: picked.has(r.id), onchange: (e) => { e.target.checked ? picked.add(r.id) : picked.delete(r.id); } }), h('span', { style: { fontWeight: 600 } }, r.name)))
          : h('p', { class: 'note' }, 'Make a routine first.')),
      h('button', { class: 'btn primary', type: 'submit' }, b ? 'Save block' : 'Start the block')));
}

/**
 * Adjusts a routine's planned sets for the block week: weight up (or down in a deload), sets added up to the cap, or about 40% fewer in a deload.
 * `sets` are the logger's set objects ({ weight, reps, warmup }) with weight in display units. Returns new sets.
 */
export function applyBlock(sets, now) {
  if (!now || !sets.length) return sets;
  const step = imperial() ? 2.5 : 1.25;
  const round = (v) => Math.round(v / step) * step;
  const warm = sets.filter(s => s.warmup), work = sets.filter(s => !s.warmup);
  let out = work.map(s => {
    const w = parseFloat(s.weight);
    return Number.isFinite(w) && w > 0 && now.weight_pct ? { ...s, weight: String(+round(w * (1 + now.weight_pct / 100)).toFixed(2)) } : { ...s };
  });
  if (now.set_factor < 1 && out.length > 1) out = out.slice(0, Math.max(1, Math.round(out.length * now.set_factor)));
  if (now.extra_sets && out.length) {
    const add = Math.max(0, Math.min(now.extra_sets, now.max_sets - out.length));
    for (let i = 0; i < add; i++) out.push({ ...out[out.length - 1] });
  }
  return [...warm, ...out];
}
