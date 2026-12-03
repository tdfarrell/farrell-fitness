// Settings > Your bands: loop and mini bands with their tension range. A band "counts as" the middle
// of its range, so band exercises get a load for records, Next steps and Output.
import { h, icon, toast } from '../ui.js';
import { post } from '../api.js';
import { state, loadSummary, markStale, imperial } from '../store.js';
import { pageHead } from '../components.js';
import { gripHandle, makeSortable } from '../sortable.js';

const LB = 2.20462;
const toU = (kg) => (imperial() ? Math.round(kg * LB) : Math.round(kg * 10) / 10);
const fromU = (v) => (imperial() ? v / LB : v);
const U = () => (imperial() ? 'lb' : 'kg');

export async function render(root) {
  await loadSummary(true);
  let list = structuredClone(state.settings.bands || []);
  const saveAll = async () => {
    try { await post('settings', { bands: list }); state.settings.bands = list; markStale(); toast('Bands saved'); draw(); }
    catch (e) { toast(e.message, 'error'); }
  };
  const section = (kind, title, hint) => {
    const rows = list.map((b, i) => ({ b, i })).filter(x => x.b.kind === kind);
    const box = h('div', { class: 'list' }, rows.map(({ b, i }) => h('div', { class: 'list-row band-row sort-row', 'data-key': String(i), 'data-label': b.name },
      gripHandle(b.name),
      h('i', { class: 'band-swatch', style: { background: b.color }, 'aria-hidden': 'true' }),
      h('div', { class: 'main' }, h('span', { class: 'title' }, b.name), h('span', { class: 'small muted' }, `${toU(b.lo_kg)} to ${toU(b.hi_kg)} ${U()}`)),
      h('span', { class: 'stat', style: { alignItems: 'flex-end' } }, h('span', { class: 'num', style: { fontSize: '20px' } }, `${toU((b.lo_kg + b.hi_kg) / 2)} ${U()}`), h('span', { class: 'tiny muted' }, 'counts as')),
      h('button', { class: 'icon-btn', 'aria-label': `Edit ${b.name}`, onclick: () => editBand(b, i) }, icon('edit', 18)))));
    makeSortable(box, { onChange: (keys) => {
      const moved = keys.map(k => list[+k]);
      const others = list.filter(b => b.kind !== kind);
      list = kind === 'loop' ? [...moved, ...others] : [...others, ...moved];
      saveAll();
    } });
    return h('section', { class: 'card', 'aria-label': title, style: { gap: '4px' } },
      h('div', { class: 'card-head' }, h('h2', null, title), h('span', { class: 'small muted' }, hint)),
      rows.length ? box : h('p', { class: 'note' }, 'None yet.'),
      h('button', { class: 'btn sm dashed', style: { marginTop: '8px', alignSelf: 'flex-start' }, onclick: () => editBand({ name: '', kind, lo_kg: 0, hi_kg: 0, color: '#9AA6B3' }, -1) }, `Add a ${kind === 'loop' ? 'loop' : 'mini'} band`));
  };
  const editBand = (b, i) => {
    const name = h('input', { id: 'bd-name', value: b.name, required: true });
    const lo = h('input', { id: 'bd-lo', inputmode: 'decimal', value: b.lo_kg ? toU(b.lo_kg) : '' });
    const hi = h('input', { id: 'bd-hi', inputmode: 'decimal', value: b.hi_kg ? toU(b.hi_kg) : '' });
    const color = h('input', { id: 'bd-color', type: 'color', value: b.color || '#9AA6B3' });
    import('../ui.js').then(({ openSheet: os, confirmSheet }) => {
      const sh = os({ title: i < 0 ? 'Add a band' : `Edit ${b.name}`, body: h('form', { class: 'stack', onsubmit: (e) => {
        e.preventDefault();
        const l = parseFloat(lo.value.replace(',', '.')), u = parseFloat(hi.value.replace(',', '.'));
        if (!name.value.trim() || !(u > 0)) { toast('Name the band and give its tension', 'error'); return; }
        const nb = { name: name.value.trim(), kind: b.kind, lo_kg: fromU(Math.min(l || 0, u)), hi_kg: fromU(Math.max(l || 0, u)), color: color.value };
        if (i < 0) list.push(nb); else list[i] = nb;
        sh.close(); saveAll();
      } },
        h('label', { class: 'field', for: 'bd-name' }, 'Name or color', name),
        h('div', { class: 'grid-2' }, h('label', { class: 'field', for: 'bd-lo' }, `Light end (${U()})`, lo), h('label', { class: 'field', for: 'bd-hi' }, `Heavy end (${U()})`, hi)),
        h('label', { class: 'field', for: 'bd-color' }, 'Swatch', color),
        h('p', { class: 'tiny muted' }, 'Most bands print a range on the packaging. It counts as the middle of the range.'),
        h('button', { class: 'btn primary block', type: 'submit' }, 'Save band'),
        i >= 0 ? h('button', { class: 'btn block danger', type: 'button', onclick: async () => {
          if (!(await confirmSheet('Remove band?', `Past sets logged with ${b.name} keep the name.`, 'Remove'))) return;
          list.splice(i, 1); sh.close(); saveAll();
        } }, 'Remove band') : null) });
    });
  };
  const ladder = () => {
    const loops = list.filter(b => b.kind === 'loop').sort((a, c) => a.lo_kg + a.hi_kg - (c.lo_kg + c.hi_kg));
    if (loops.length < 2) return null;
    const steps = [...loops.map(b => b.name), `${loops[loops.length - 1].name} + ${loops[0].name}`];
    return h('section', { class: 'card', 'aria-label': 'How Next steps moves you up' },
      h('h2', null, 'Moving up a band'),
      h('p', { class: 'note small' }, 'When you reach the top of your rep range on every set, Next steps suggests the next band. After the heaviest, two bands together.'),
      h('div', { class: 'band-ladder' }, steps.map((n, i) => h('span', { class: 'chip', 'aria-pressed': 'false' }, `${i + 1}. ${n}`))));
  };
  const draw = () => root.replaceChildren(
    pageHead('Settings', 'Your bands'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      section('loop', 'Loop bands', 'pull-ups, presses, face pulls'),
      section('mini', 'Mini bands', 'glutes and hips'),
      ladder()));
  draw();
}
