// Food > Ultra-processed share: calories from ultra-processed food over the last 7 days, by day,
// against the 4 weeks before, with the foods that add the most.
import { h, fmt0 } from '../ui.js';
import { get } from '../api.js';
import { pageHead, loading } from '../components.js';

export async function render(root) {
  root.replaceChildren(loading());
  const r = await get('food/processing');
  const w = r.week, b = r.before;
  const diff = w.share != null && b.share != null ? w.share - b.share : null;
  const maxV = Math.max(50, ...r.days.map(d => d.share || 0));
  const isEnd = (d) => [0, 6].includes(new Date(d + 'T12:00:00').getDay());
  root.replaceChildren(
    pageHead('Food quality, last 7 days', 'Ultra-processed'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Share of calories' },
        h('div', { class: 'card-head', style: { alignItems: 'flex-end' } },
          h('span', { class: 'stat' }, h('span', { class: 'label' }, 'Calories from ultra-processed food'), h('span', { class: 'num', style: { fontSize: '40px', color: 'var(--primary)' } }, w.share == null ? '-' : `${w.share}%`)),
          b.share != null ? h('span', { class: 'small muted', style: { textAlign: 'right' } }, `Prior 4 weeks ${b.share}%`,
            diff != null && Math.abs(diff) >= 1 ? h('b', { style: { display: 'block', color: diff < 0 ? 'var(--green)' : 'var(--warn-ink)' } }, `${Math.abs(diff)} points ${diff < 0 ? 'lower' : 'higher'}`) : null) : null),
        h('div', { class: 'mini-bars', style: { height: '130px' }, role: 'img', 'aria-label': `By day: ${r.days.map(d => `${new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' })} ${d.share ?? 'no data'}${d.share != null ? '%' : ''}`).join(', ')}` },
          r.days.map(d => h('span', { class: 'mb' }, h('span', { class: 'tiny', style: { fontWeight: 600 } }, d.share == null ? '' : `${d.share}%`),
            h('span', { class: 'mb-stack' }, h('span', { style: { height: `${((d.share || 0) / maxV) * 90}px`, background: isEnd(d.date) ? 'var(--kcal)' : 'var(--primary)' } })),
            h('span', { class: 'tiny muted' }, new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }))))),
        r.weekend != null && r.weekday != null && r.weekend - r.weekday >= 8 ? h('p', { class: 'callout warn small', style: { margin: 0 } }, `Weekends run about ${fmt0(r.weekend - r.weekday)} points higher than weekdays.`) : null,
        w.coverage != null && w.coverage < 80 ? h('p', { class: 'tiny muted' }, `Known for ${w.coverage}% of what you logged. Scanned foods carry it; mark your own foods in the food editor.`) : null),
      h('section', { class: 'card', 'aria-label': 'Top contributors', style: { gap: 0 } },
        h('h2', { style: { marginBottom: '6px' } }, 'Top contributors'),
        r.top.length ? h('div', { class: 'list' }, r.top.map(t => h('div', { class: 'list-row' },
          h('div', { class: 'main' }, h('span', { class: 'title' }, t.name), h('span', { class: 'small muted' }, `${t.times} time${t.times === 1 ? '' : 's'} this week${t.weekend ? ', weekends too' : ''}`)),
          h('span', { class: 'num small' }, `${fmt0(t.kcal)} kcal`)))) : h('p', { class: 'note' }, 'Nothing ultra-processed logged this week, or the foods you logged have no processing level yet.')),
      h('section', { class: 'card', 'aria-label': 'Why it is tracked' },
        h('h2', null, "Why it's tracked"),
        h('p', { class: 'small' }, 'In a controlled NIH trial (Hall, 2019), people ate about 500 kcal a day more on an ultra-processed diet than on a matched unprocessed one, without trying to.'),
        h('p', { class: 'small muted' }, 'Processing level comes from Open Food Facts (NOVA group 4 is ultra-processed) when you scan a barcode. Recipes count by their ingredients. No target is set; the trend is what matters.'))));
}
