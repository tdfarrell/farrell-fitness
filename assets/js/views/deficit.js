// Food > Deficit (#/food/deficit): today, week and month against your burn; #/food/deficit/project, the projection
// calculator; #/food/deficit/settings, warnings. Also exports the deficit card (Today, Food log, Food overview)
// and the check before logging a food that would take you over your target.
import { h, icon, fmt0, todayISO, shortDate, openSheet, toast } from '../ui.js';
import { post } from '../api.js';
import { state, loadSummary, markStale, toDisplayW, fromDisplayW, wUnit } from '../store.js';
import { pageHead, loading } from '../components.js';
import { chart } from '../charts.js';
import { addDays } from '../tdee.js';
import { deficitSettings, burnOn, levelOf, dailyDeficits, summarize, project, estimateStatus, estimateLabel, KCAL_PER_KG } from '../deficit.js';

const COLOR = { ok: 'var(--primary)', near: 'var(--kcal)', over: 'var(--red)', overburn: 'var(--red)' };
const fmtK = (n) => fmt0(Math.round(n));
const lbOrKg = (kg) => `${(toDisplayW(Math.abs(kg))).toFixed(1)} ${wUnit()}`;

// Food logged since the summary was loaded, so warnings stay right while the add sheet is open.
let pending = { ref: null, kcal: 0 };
export function noteLogged(kcal) {
  if (pending.ref !== state.summary) pending = { ref: state.summary, kcal: 0 };
  pending.kcal += kcal || 0;
}

/** Today's numbers: burn, eaten, target, planned deficit and warning level. */
export function todayNumbers() {
  const s = state.summary;
  if (!s || !state.model || !state.targets) return null;
  const today = todayISO();
  const set = deficitSettings(state.settings);
  const tday = s.days.find(d => d.date === today) || { kcal: 0 };
  const extra = pending.ref === s ? pending.kcal : 0;
  const eaten = Math.round((tday.kcal || 0) + extra);
  const b = burnOn(state.model, s.days, today, set.adjust);
  const target = Math.round(state.targets.kcal);
  return { set, burn: b.burn, base: b.base, adj: b.adj, act: b.act, eaten, target, planned: Math.round(b.base - target), deficit: b.burn - eaten, level: levelOf(eaten, target, b.burn, set),
    est: estimateLabel(estimateStatus(state.model, state.settings, today, s.about_missing)) };
}

function statusText(n) {
  const left = n.target - n.eaten;
  switch (n.level) {
    case 'ok': return [h('b', null, fmtK(left)), ' left before your target'];
    case 'near': return [h('b', null, fmtK(left)), ' left before your target. Getting close.'];
    case 'over': return [h('b', null, `${fmtK(-left)} over`), ` your target. Still a ${fmtK(n.deficit)} deficit.`];
    default: return [h('b', null, `${fmtK(n.eaten - n.burn)} over`), ' your burn: no deficit today.'];
  }
}

function bar(n) {
  const max = Math.max(n.burn, n.eaten, n.target) || 1;
  return h('div', { class: 'df-bar', role: 'img', 'aria-label': `Eaten ${fmtK(n.eaten)} of a ${fmtK(n.target)} target and a ${fmtK(n.burn)} burn` },
    h('span', { class: 'df-fill', style: { width: `${Math.min(100, n.eaten / max * 100)}%`, background: COLOR[n.level] } }),
    h('span', { class: 'df-tick', style: { left: `${n.target / max * 100}%` } }),
    n.burn < max ? h('span', { class: 'df-tick burn', style: { left: `${n.burn / max * 100}%` } }) : null);
}

/** The deficit card. compact: the strip on the food screens. Null when hidden in settings or there's no model yet. */
export function deficitCard({ compact = false, where = 'today' } = {}) {
  const n = todayNumbers();
  if (!n) return null;
  if ((where === 'today' && !n.set.show_today) || (where === 'food' && !n.set.show_food)) return null;
  const neg = n.deficit < 0;
  const big = neg ? `+${fmtK(-n.deficit)}` : fmtK(n.deficit);
  if (compact) {
    return h('a', { class: `df-strip lv-${n.level}`, href: '#/food/deficit', 'aria-label': 'Deficit today' },
      h('div', { class: 'df-strip-head' }, h('span', null, h('b', { class: 'num' }, big), ' ', h('span', { class: 'small muted' }, neg ? 'surplus' : 'deficit so far')),
        h('span', { class: 'small muted' }, n.level === 'over' || n.level === 'overburn' ? `${fmtK(n.eaten - n.target)} over target` : `${fmtK(n.target - n.eaten)} left to target`)),
      bar(n),
      n.level !== 'ok' ? h('span', { class: 'df-strip-msg', role: 'status' }, ...statusText(n)) : null,
      n.est ? h('span', { class: 'df-est small' }, h('b', null, n.est.tag), ': burn is still an estimate') : null);
  }
  // On Today the whole card opens the Deficit page; on that page it's just the card.
  const linked = where !== 'page';
  return h(linked ? 'a' : 'section', { class: `card df-card lv-${n.level}${linked ? ' df-link' : ''}`, 'aria-label': linked ? 'Deficit today. Open the Deficit page' : 'Deficit today', href: linked ? '#/food/deficit' : null },
    h('div', { class: 'card-head', style: { alignItems: 'baseline' } }, h('h2', null, 'Deficit'),
      h('span', { class: 'small muted df-planned' }, `Planned ${fmtK(n.planned)}`, linked ? icon('right', 16) : null)),
    n.est ? h('div', { class: 'df-est' }, h('span', { class: 'df-est-tag' }, n.est.tag), h('span', { class: 'small' }, n.est.text)) : null,
    h('div', { class: 'df-big' }, h('span', { class: 'num' }, big), h('span', { class: 'muted' }, neg ? 'Surplus' : 'Deficit so far')),
    bar(n),
    h('div', { class: 'df-legend small muted' }, h('span', null, `Target ${fmtK(n.target)}`), h('span', null, `Burn ${fmtK(n.burn)}`)),
    h('div', { class: 'df-stats' },
      h('span', null, h('b', { class: 'num' }, fmtK(n.burn)), h('span', { class: 'tiny muted' }, 'Burn, full day')),
      h('span', null, h('b', { class: 'num' }, fmtK(n.eaten)), h('span', { class: 'tiny muted' }, 'Eaten')),
      h('span', null, h('b', { class: 'num' }, fmtK(n.target)), h('span', { class: 'tiny muted' }, 'Target'))),
    h('p', { class: 'df-msg', role: 'status' }, ...statusText(n)));
}

/**
 * Before logging food for today: if it would take you past your target, ask first.
 * Resolves true to log it, false to go back and change it.
 */
export function checkBeforeLog(kcal, name, date) {
  const n = todayNumbers();
  if (!n || date !== todayISO() || !n.set.before_log || !(kcal > 0)) return Promise.resolve(true);
  const after = n.eaten + kcal;
  if (after <= n.target) return Promise.resolve(true);
  const room = n.target - n.eaten;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const sh = openSheet({ title: 'Over your target', onClose: () => finish(false), body: (api) => {
      api.body.append(h('div', { class: 'stack' },
        h('div', { class: 'df-warn' }, icon('flame', 22),
          h('div', null, h('b', null, `This takes you ${fmtK(after - n.target)} over your target`),
            h('p', { style: { margin: '4px 0 0' } }, `${name}: ${fmtK(kcal)} kcal. ${room > 0 ? `You have ${fmtK(room)} left.` : `You're already ${fmtK(-room)} over.`} Your deficit today would ${after > n.burn ? `turn into a ${fmtK(after - n.burn)} surplus` : `drop to ${fmtK(n.burn - after)} (planned ${fmtK(n.planned)})`}.`))),
        h('div', { class: 'grid-2' },
          h('button', { class: 'btn', onclick: () => { finish(true); sh.close(); } }, 'Log it anyway'),
          h('button', { class: 'btn primary', onclick: () => { finish(false); sh.close(); } }, 'Change amount')),
        room > 0 ? h('p', { class: 'note small' }, `About ${Math.max(0, Math.floor(room / kcal * 100))}% of this amount fits.`) : null,
        h('p', { class: 'note small' }, 'You can turn this off in Settings > Deficit and warnings.')));
    } });
  });
}

/* ---------- the screen ---------- */

export async function render(root, params = []) {
  if (params[0] === 'project') return renderProject(root);
  if (params[0] === 'settings') return renderSettings(root);
  root.replaceChildren(loading());
  await loadSummary();
  const { summary, model } = state;
  const today = todayISO();
  const set = deficitSettings(state.settings);
  const n = todayNumbers();
  let tab = new URLSearchParams(location.hash.split('?')[1] || '').get('view') || 'week';
  const planned = n?.planned ?? 0;
  const draw = () => {
    const from = tab === 'month' ? addDays(today, -29) : addDays(today, -6);
    const list = dailyDeficits(model, summary.days, today, from, set.adjust);
    const done = list.filter(d => !d.today);
    // Today isn't finished: it shows on the chart but stays out of the totals.
    const sm = summarize(done);
    const trendKg = (d) => model.series.find(s => s.date === d)?.trend ?? null;
    const tStart = trendKg(addDays(from, -1)) ?? trendKg(from), tNow = model.trendKg;
    const days = []; for (let d = from; d <= today; d = addDays(d, 1)) days.push(d);
    const byDate = new Map(list.map(d => [d.date, d]));
    const vals = days.map(d => byDate.get(d)?.deficit ?? 0);
    const chartEl = chart({ n: days.length, w: matchMedia('(min-width: 1024px)').matches ? 600 : 640, h: 190, yMin: Math.min(0, ...vals),
      bars: [{ values: vals, colorFn: (v, i) => (byDate.get(days[i])?.today ? 'var(--soft-primary)' : v < 0 ? 'var(--red)' : v >= planned ? 'var(--primary)' : '#7F97B8') }],
      hline: planned > 0 ? { value: planned, color: 'var(--ink)' } : undefined,
      xLabels: tab === 'month' ? [0, 7, 14, 21, days.length - 1].map(i => ({ i, text: String(+days[i].slice(8)) })) : days.map((d, i) => ({ i, text: new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }) })),
      yFormat: (v) => fmt0(v), label: `Daily deficit, ${tab === 'month' ? 'last 30 days' : 'last 7 days'}: ${list.map(d => `${shortDate(d.date)} ${fmtK(d.deficit)}`).join(', ')}` });
    const estBanner = n?.est ? h('section', { class: 'df-est card', 'aria-label': 'Estimate' }, h('span', { class: 'df-est-tag' }, n.est.tag), h('span', { class: 'small' }, n.est.text),
      n.est.text.includes('About you') ? h('a', { class: 'small', href: '#/settings', style: { fontWeight: 600 } }, 'Open Settings') : null) : null;
    const tabs = h('div', { class: 'segmented big', role: 'tablist', 'aria-label': 'Range' },
      [['today', 'Today'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; draw(); } }, l)));
    const rangeCard = tab === 'today' ? null : h('section', { class: 'card', 'aria-label': tab === 'month' ? 'Last 30 days' : 'Last 7 days' },
      h('span', { class: 'small muted' }, tab === 'month' ? 'Last 30 days' : 'Last 7 days', ', finished days'),
      h('div', { class: 'df-big' }, h('span', { class: 'num' }, sm.total < 0 ? `+${fmtK(-sm.total)}` : fmtK(sm.total)), h('span', { class: 'muted' }, sm.total < 0 ? 'kcal surplus' : 'kcal deficit')),
      h('div', { class: 'df-stats' },
        h('span', null, h('b', { class: 'num' }, sm.avg != null ? fmtK(sm.avg) : '-'), h('span', { class: 'tiny muted' }, 'Average a day')),
        h('span', null, h('b', { class: 'num' }, fmtK(planned)), h('span', { class: 'tiny muted' }, 'Planned a day')),
        h('span', null, h('b', { class: 'num' }, sm.total > 0 ? `≈ ${lbOrKg(sm.kg)}` : '-'), h('span', { class: 'tiny muted' }, 'Fat that’s worth'))),
      chartEl,
      h('div', { class: 'legend' }, h('span', null, h('i', { style: { background: 'var(--primary)' } }), 'At or past planned'), h('span', null, h('i', { style: { background: '#7F97B8' } }), 'Smaller'),
        h('span', null, h('i', { style: { background: 'var(--red)' } }), 'Surplus'), h('span', null, h('i', { style: { background: 'var(--soft-primary)' } }), 'Today so far')),
      h('p', { class: 'note small' }, `${done.length} logged day${done.length === 1 ? '' : 's'}${sm.surplus ? `, ${sm.surplus} with a surplus` : ''}. ${imperialNote()}${tStart != null && tNow != null ? ` Weight trend: ${toDisplayW(tStart).toFixed(1)} to ${toDisplayW(tNow).toFixed(1)} ${wUnit()} (${tNow - tStart <= 0 ? '−' : '+'}${toDisplayW(Math.abs(tNow - tStart)).toFixed(1)}), the real check.` : ''} Days not logged are left out.`));
    const how = n ? h('section', { class: 'card', 'aria-label': 'How burn is worked out', style: { gap: 0 } }, h('h2', null, 'How burn is worked out'),
      h('div', { class: 'list' },
        h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, 'Weight-based expenditure', n.est ? h('span', { class: 'df-est-tag', style: { marginLeft: '8px' } }, n.est.tag) : null),
          h('span', { class: 'small muted' }, n.est ? n.est.text : 'From 3 weeks of eating and your weight trend')), h('b', null, fmtK(n.base))),
        h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, 'This week’s activity'),
          h('span', { class: 'small muted' }, !set.adjust ? 'Turned off in settings' : n.act.enough ? `WHOOP active calories: ${fmtK(n.act.week)} a day this week against ${fmtK(n.act.usual)} usually` : 'Needs at least 4 days this week and 10 in the last 4 weeks of WHOOP data')),
          h('b', null, `${n.adj >= 0 ? '+' : '−'}${fmtK(Math.abs(n.adj))}`)),
        h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, 'Burn a day')), h('b', null, fmtK(n.burn)))),
      h('p', { class: 'note small', style: { marginTop: '8px' } }, 'Updates every day as your weight trend and the week’s activity change. Your calorie target stays fixed.')) : null;
    root.replaceChildren(pageHead('Food', 'Deficit', [h('a', { class: 'btn sm', href: '#/food/deficit/project' }, icon('target', 18), 'Project'), h('a', { class: 'btn sm', href: '#/food/deficit/settings', 'aria-label': 'Deficit settings' }, icon('settings', 18))]),
      h('div', { class: 'df-layout' }, h('div', { class: 'stack' }, estBanner, tabs, tab === 'today'
        ? (list.some(d => d.today) ? deficitCard({ where: 'page' }) : h('section', { class: 'card' }, h('h2', null, 'Today'), h('p', { class: 'note' }, `Nothing logged yet today. Your burn today is about ${fmtK(n?.burn ?? 0)}; the deficit shows once you log food.`), h('a', { class: 'btn', href: '#/food/diary', style: { alignSelf: 'flex-start' } }, icon('plus', 18), 'Log food')))
        : rangeCard), h('div', { class: 'stack' }, how,
        h('a', { class: 'card linkish', href: '#/food/deficit/project', style: { textDecoration: 'none', color: 'inherit', gap: '4px' } }, h('h2', null, 'Projection'), h('span', { class: 'small muted' }, 'Where a steady deficit takes you in 90 days, and when you’d reach your goal')))));
  };
  draw();
}

const imperialNote = () => (wUnit() === 'lb' ? '3,500 kcal ≈ 1 lb of fat.' : '7,700 kcal ≈ 1 kg of fat.');

/* ---------- projection calculator ---------- */

async function renderProject(root) {
  root.replaceChildren(loading());
  await loadSummary();
  const { summary, model } = state;
  const today = todayISO();
  const set = deficitSettings(state.settings);
  const recent = summarize(dailyDeficits(model, summary.days, today, addDays(today, -28), set.adjust).filter(d => !d.today));
  const avg = recent.avg && recent.days >= 7 ? recent.avg : null;
  let deficit = 500, days = 90;
  let startKg = model.trendKg ?? 80;
  let goalKg = state.settings.goal?.target_kg ?? null;
  const unit = wUnit();
  const presets = [250, 500, 750, 1000];
  const box = h('div', { class: 'stack' });
  const dateIn = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: n > 300 ? 'numeric' : undefined });
  const draw = () => {
    const p = project({ startKg, deficit, days, goalKg });
    const cmp = [...presets, ...(avg ? [avg] : [])].map(d => ({ d, r: project({ startKg, deficit: d, days, goalKg }), mine: d === avg }));
    const dIn = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 2000, step: 50, value: deficit, id: 'pj-d', onchange: (e) => { deficit = Math.max(0, Math.min(2000, +e.target.value || 0)); draw(); } });
    const nIn = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 7, max: 730, value: days, id: 'pj-n', onchange: (e) => { days = Math.max(7, Math.min(730, +e.target.value || 90)); draw(); } });
    const sIn = h('input', { class: 'input', type: 'number', inputmode: 'decimal', step: 0.1, value: toDisplayW(startKg).toFixed(1), id: 'pj-s', onchange: (e) => { const v = fromDisplayW(e.target.value); if (v) { startKg = v; draw(); } } });
    const gIn = h('input', { class: 'input', type: 'number', inputmode: 'decimal', step: 0.1, value: goalKg ? toDisplayW(goalKg).toFixed(1) : '', placeholder: 'None', id: 'pj-g', onchange: (e) => { goalKg = e.target.value ? fromDisplayW(e.target.value) : null; draw(); } });
    const step = Math.max(1, Math.round(days / 30));
    const pts = p.series.filter((_, i) => i % step === 0 || i === p.series.length - 1).map(toDisplayW);
    const lo = Math.min(...pts, goalKg && goalKg > p.endKg - 5 ? toDisplayW(goalKg) : Infinity), hi = Math.max(...pts);
    const lost = startKg - p.endKg;
    box.replaceChildren(
      h('section', { class: 'card', 'aria-label': 'Inputs' }, h('h2', null, 'If I keep a deficit of…'),
        h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Deficit' },
          ...presets.map(v => h('button', { class: 'chip', role: 'radio', 'aria-checked': String(deficit === v), onclick: () => { deficit = v; draw(); } }, fmt0(v))),
          avg ? h('button', { class: 'chip', role: 'radio', 'aria-checked': String(deficit === avg), onclick: () => { deficit = avg; draw(); } }, `My average (${fmt0(avg)})`) : null),
        h('div', { class: 'grid-2' }, h('label', { class: 'field', for: 'pj-d' }, 'Deficit a day (kcal)', dIn), h('label', { class: 'field', for: 'pj-n' }, 'For (days)', nIn)),
        h('div', { class: 'grid-2' }, h('label', { class: 'field', for: 'pj-s' }, `Starting weight (${unit}, trend)`, sIn), h('label', { class: 'field', for: 'pj-g' }, `Goal weight (${unit})`, gIn))),
      h('section', { class: 'card', 'aria-label': 'Result' },
        h('span', { class: 'small muted' }, `In ${fmt0(days)} days, by ${dateIn(days)}`),
        h('div', { class: 'card-head', style: { alignItems: 'baseline' } }, h('span', { class: 'num', style: { fontSize: '44px' } }, toDisplayW(p.endKg).toFixed(1), h('span', { class: 'unit' }, ` ${unit}`)),
          h('b', { class: lost > 0 ? 'gain' : '' }, lost > 0 ? `−${lbOrKg(lost)}` : 'No change')),
        goalKg ? h('p', { style: { margin: 0 } }, goalKg >= startKg ? 'Your goal is at or above your starting weight.' : p.goalDay != null ? [`Goal of `, h('b', null, `${toDisplayW(goalKg).toFixed(1)} ${unit}`), ` reached around `, h('b', null, dateIn(p.goalDay)), ` (${fmt0(p.goalDay)} days) at ${fmt0(deficit)} a day.`] : `At ${fmt0(deficit)} a day you wouldn’t reach ${toDisplayW(goalKg).toFixed(1)} ${unit} within 3 years.`) : null,
        pts.length > 1 ? chart({ n: pts.length, w: 640, h: 200, lines: [{ values: pts, color: 'var(--primary)', endDot: true }], hline: goalKg && toDisplayW(goalKg) >= lo - 1 ? { value: toDisplayW(goalKg), color: 'var(--green)' } : undefined,
          yMin: Math.floor(lo - 1), yMax: Math.ceil(hi + 0.5), xLabels: [{ i: 0, text: 'Now' }, { i: pts.length - 1, text: dateIn(days) }], yFormat: (v) => fmt0(v),
          label: `Projected weight from ${toDisplayW(startKg).toFixed(1)} to ${toDisplayW(p.endKg).toFixed(1)} ${unit} over ${days} days` }) : null,
        p.weeklyPct > 1 ? h('p', { class: 'df-msg lv-near', style: { margin: 0 } }, `That’s about ${p.weeklyPct.toFixed(1)}% of your body weight a week. Losing faster than about 1% a week makes muscle loss more likely.`) : null,
        h('p', { class: 'note small' }, `Slows a little as you get lighter, because a lighter body burns less. ${imperialNote()}`)),
      h('section', { class: 'card', 'aria-label': 'Compare', style: { gap: 0 } }, h('h2', null, 'Compare'),
        h('div', { class: 'list' }, ...cmp.map(({ d, r, mine }) => h('button', { class: 'list-row linkish', type: 'button', onclick: () => { deficit = d; draw(); }, style: { width: '100%', background: 'none', border: 0, textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer' } },
          h('div', { class: 'main' }, h('span', { class: 'title' }, mine ? `Your average (${fmt0(d)})` : `${fmt0(d)} a day`),
            goalKg && goalKg < startKg ? h('span', { class: 'small muted' }, r.goalDay != null ? `Goal ${dateIn(r.goalDay)}` : 'Goal not within 3 years') : null),
          h('b', null, `${dateIn(days)}: ${toDisplayW(r.endKg).toFixed(1)}`))))));
  };
  draw();
  root.replaceChildren(pageHead('Deficit', 'Projection'), h('div', { style: { maxWidth: '760px' } }, box));
}

/* ---------- settings ---------- */

async function renderSettings(root) {
  await loadSummary();
  const draw = () => {
    const set = deficitSettings(state.settings);
    const save = async (patch) => {
      try { const r = await post('settings', { deficit: patch }); state.settings = r.settings; markStale(); draw(); }
      catch (e) { toast(e.message, 'error'); draw(); }
    };
    const sw = (label, key, sub) => h('label', { class: 'set-row-line' }, h('span', { class: 'main' }, h('span', { class: 'title' }, label), sub ? h('span', { class: 'small muted' }, sub) : null),
      h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !!set[key], 'aria-label': label, onchange: (e) => save({ [key]: e.target.checked }) }));
    const presets = [[100, '100 kcal'], [200, '200 kcal'], [300, '300 kcal'], [500, '500 kcal']];
    const isPreset = set.warn_mode === 'kcal' && presets.some(p => p[0] === set.warn_kcal);
    const custom = set.warn_mode === 'kcal' && !isPreset;
    const cIn = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 2000, step: 10, id: 'df-c', value: set.warn_kcal, onchange: (e) => save({ warn_mode: 'kcal', warn_kcal: Math.max(0, Math.min(2000, +e.target.value || 0)) }) });
    const pIn = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 1, max: 50, id: 'df-p', value: set.warn_pct, onchange: (e) => save({ warn_mode: 'pct', warn_pct: Math.max(1, Math.min(50, +e.target.value || 10)) }) });
    const t = state.targets?.kcal;
    root.replaceChildren(pageHead('Settings', 'Deficit and warnings'),
      h('div', { class: 'stack', style: { maxWidth: '720px' } },
        h('section', { class: 'card', 'aria-label': 'Warn me when I’m close' }, h('h2', null, 'Warn me when I’m close'),
          h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Warn within' },
            ...presets.map(([v, l]) => h('button', { class: 'chip', role: 'radio', 'aria-checked': String(set.warn_mode === 'kcal' && set.warn_kcal === v), onclick: () => save({ warn_mode: 'kcal', warn_kcal: v }) }, l)),
            h('button', { class: 'chip', role: 'radio', 'aria-checked': String(set.warn_mode === 'pct'), onclick: () => save({ warn_mode: 'pct' }) }, `${set.warn_pct}% of target`),
            h('button', { class: 'chip', role: 'radio', 'aria-checked': String(custom), onclick: () => { if (!custom) save({ warn_mode: 'kcal', warn_kcal: set.warn_kcal === 150 ? 250 : 150 }); } }, 'Custom')),
          custom ? h('label', { class: 'field', for: 'df-c', style: { maxWidth: '220px' } }, 'Custom (kcal)', cIn) : null,
          set.warn_mode === 'pct' ? h('label', { class: 'field', for: 'df-p', style: { maxWidth: '220px' } }, 'Percent of target', pIn) : null,
          h('p', { class: 'note small' }, `The deficit card and the food strip turn orange this close to your target${t ? ` (from ${fmt0(t - (set.warn_mode === 'pct' ? t * set.warn_pct / 100 : set.warn_kcal))} kcal today)` : ''}, and red past it.`)),
        h('section', { class: 'card', 'aria-label': 'Warnings', style: { gap: 0 } }, h('h2', null, 'Warnings'),
          sw('Warn before logging a food that takes me over', 'before_log', 'Over my target'),
          sw('Show when I’m over my burn', 'over_burn', 'No deficit at all'),
          sw('Show on Today', 'show_today'), sw('Show on the food screens', 'show_food')),
        h('section', { class: 'card', 'aria-label': 'Burn', style: { gap: 0 } }, h('h2', null, 'Burn'),
          sw('Adjust burn for this week’s activity', 'adjust', 'WHOOP active calories, 7-day average against your usual'),
          h('p', { class: 'note small', style: { marginTop: '8px' } }, 'Your calorie target doesn’t change with activity. Only the deficit you see does. All of this is in the app; nothing sends notifications.'))));
  };
  draw();
}
