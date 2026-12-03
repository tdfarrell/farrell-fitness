// Insights > Fueling and timing: lifting days against rest days, protein through the day, protein
// after lifting, and carbs before lifting against how your top sets went. Last 90 days.
import { h, fmt0, fmt1 } from '../ui.js';
import { pageHead, loading } from '../components.js';
import { loadDaytime } from '../daytime.js';

export async function renderFueling(root) {
  root.replaceChildren(loading());
  const d = await loadDaytime();
  const f = d.fueling;

  const rows = [['Calories', 'kcal', 'var(--kcal)'], ['Protein', 'protein', 'var(--red)'], ['Carbs', 'carbs', 'var(--yellow)'], ['Fat', 'fat', 'var(--green)'], ['Fiber', 'fiber', 'var(--fiber)']];
  const rel = (k) => (f.rest[k] ? Math.abs(f.lift[k] - f.rest[k]) / f.rest[k] : 0);
  const biggest = rows.slice(1).sort((a, b) => rel(b[1]) - rel(a[1]))[0]?.[1];
  const enough = f.lift.days >= 5 && f.rest.days >= 5;
  const dk = enough ? f.lift.kcal - f.rest.kcal : 0;
  const split = h('section', { class: 'card', 'aria-label': 'Lifting days against rest days' },
    h('h2', null, 'Lifting days against rest days'),
    enough ? h('div', { class: 'fuel-table', role: 'table' },
      h('div', { class: 'fuel-row head', role: 'row' }, h('span', { role: 'columnheader' }, 'Daily average'), h('span', { role: 'columnheader' }, `Lifting, ${f.lift.days}`), h('span', { role: 'columnheader' }, `Rest, ${f.rest.days}`), h('span', { role: 'columnheader' }, 'Gap')),
      rows.map(([n, k, c]) => {
        const gap = (f.lift[k] ?? 0) - (f.rest[k] ?? 0);
        return h('div', { class: 'fuel-row' + (k === biggest ? ' hl' : ''), role: 'row' },
          h('span', { role: 'cell' }, h('i', { class: 'swatch', style: { background: c } }), n),
          h('span', { role: 'cell', class: 'num' }, fmt0(f.lift[k])), h('span', { role: 'cell', class: 'num' }, fmt0(f.rest[k])),
          h('span', { role: 'cell', class: 'num' }, `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${fmt0(Math.abs(gap))}`));
      })) : h('p', { class: 'note' }, 'Needs at least 5 logged lifting days and 5 rest days in the last 90 days.'),
    enough ? h('p', { class: 'note small' }, Math.abs(dk) < 50 ? 'You eat about the same whether you lift or not.'
      : dk > 0 ? `You already eat more when you lift${biggest === 'carbs' ? ', mostly carbs' : ''}. Check the weekly report to see whether the week still lands on target.` : 'You eat less on lifting days than rest days. A bigger meal after lifting is an easy place to add.') : null);

  const maxP = Math.max(60, ...f.meals.map(m => m.protein));
  const hit = f.meals.filter(m => m.protein >= 30).length;
  const sorted = [...f.meals].sort((a, b) => b.protein - a.protein);
  const tip = f.meals.length >= 2 && sorted[0].protein >= 45 && sorted[sorted.length - 1].protein < 30
    ? `Moving about ${fmt0(Math.min(sorted[0].protein - 30, 30 - sorted[sorted.length - 1].protein))} g from ${sorted[0].meal.toLowerCase()} to ${sorted[sorted.length - 1].meal.toLowerCase()} would spread it more evenly.` : null;
  const pp = f.post_protein;
  const protein = h('section', { class: 'card', 'aria-label': 'Protein through the day' },
    h('div', { class: 'card-head' }, h('h2', null, 'Protein through the day'), h('span', { class: 'small muted' }, 'average by meal')),
    f.meals.length ? h('div', { class: 'stack', style: { gap: '10px' } },
      f.meals.map(m => h('div', { class: 'meal-bar' },
        h('span', { class: 'small', style: { fontWeight: 600 } }, m.meal),
        h('span', { class: 'mb-track', role: 'img', 'aria-label': `${m.meal}, ${fmt0(m.protein)} grams of protein on average` },
          h('span', { class: 'mb-fill', style: { width: `${(m.protein / maxP) * 100}%`, background: m.protein >= 30 ? 'var(--red)' : 'var(--soft-red, #E8A5A3)' } }),
          h('span', { class: 'mb-mark', style: { left: `${(30 / maxP) * 100}%` }, 'aria-hidden': 'true' })),
        h('span', { class: 'num small', style: { textAlign: 'right' } }, `${fmt0(m.protein)} g`))),
      h('p', { class: 'tiny muted' }, `The line marks 30 g, a common target for each meal. ${hit} of ${f.meals.length} meals reach it.`),
      tip ? h('p', { class: 'note small' }, tip) : null) : h('p', { class: 'note' }, 'Log a few weeks of meals to see this.'),
    pp.sessions ? h('div', { style: { borderTop: '1px solid var(--rule)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' } },
      h('div', { class: 'kv' }, h('span', { style: { fontWeight: 600 } }, 'Protein within 2 hours of lifting'), h('span', { class: 'num' }, `${pp.had} of ${pp.sessions}`)),
      h('div', { class: 'dot-row', role: 'img', 'aria-label': `Last ${pp.sessions} lifting sessions: ${pp.had} had protein within 2 hours` },
        pp.list.map(x => h('span', { class: 'dot-cell' + (x ? ' on' : '') }))),
      h('p', { class: 'tiny muted' }, '20 g or more logged in the 2 hours after a session ends, going by when you logged it.')) : null);

  const cb = f.carbs_before;
  const groups = [['Under 20 g', cb.low], ['20 to 40 g', cb.mid], ['40 g or more', cb.high]];
  const any = groups.some(([, g]) => g.n);
  const maxAbs = Math.max(2, ...groups.map(([, g]) => Math.abs(g.pct || 0)));
  const cf = f.caffeine;
  const carbs = h('section', { class: 'card', 'aria-label': 'Fuel before lifting and top sets' },
    h('h2', null, 'Carbs before lifting'),
    h('span', { class: 'small muted' }, 'Top set weight against your usual, by carbs logged in the 3 hours before'),
    any ? h('div', { class: 'fuel-bars', role: 'img', 'aria-label': groups.map(([l, g]) => `${l}: ${g.pct == null ? 'no sessions' : `top sets ${fmt1(Math.abs(g.pct))} percent ${g.pct >= 0 ? 'heavier' : 'lighter'}, ${g.n} sessions`}`).join('. ') },
      groups.map(([l, g], i) => {
        const v = g.pct ?? 0, hgt = (Math.abs(v) / maxAbs) * 46;
        return h('div', { class: 'fb-col' },
          h('span', { class: 'fb-area' },
            h('span', { class: 'fb-bar', style: { height: `${Math.max(2, hgt)}px`, [v >= 0 ? 'bottom' : 'top']: '50%', background: i === 2 ? 'var(--primary)' : v < 0 ? 'var(--soft-kcal)' : 'var(--soft-primary)' } }),
            h('span', { class: 'fb-val num', style: { [v >= 0 ? 'bottom' : 'top']: `calc(50% + ${Math.max(2, hgt) + 4}px)` } }, g.pct == null ? '-' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt1(Math.abs(v)).replace('.0', '')}%`)),
          h('span', { class: 'small', style: { fontWeight: 600 } }, l), h('span', { class: 'tiny muted' }, `${g.n} session${g.n === 1 ? '' : 's'}`));
      })) : h('p', { class: 'note' }, 'Needs lifting sessions with food logged before them. Your usual for each lift is its median over the 8 weeks before.'),
    h('p', { class: 'note small' }, `${cf.yes.n >= 5 && cf.no.n >= 5 ? `Caffeine before lifting shows ${Math.abs(cf.yes.pct - cf.no.pct) < 1.5 ? 'no clear difference' : `top sets ${fmt1(Math.abs(cf.yes.pct - cf.no.pct))}% ${cf.yes.pct > cf.no.pct ? 'heavier' : 'lighter'}`} (${cf.yes.n} sessions). ` : ''}A pattern in ${cb.low.n + cb.mid.n + cb.high.n} sessions, not proof of cause.`));

  root.replaceChildren(
    pageHead('Insights, last 90 days', 'Fueling and timing'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } }, split, protein, carbs));
}
