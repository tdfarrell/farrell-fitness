// Insights > What moved expenditure: the adaptive estimate against weekly steps, a rough split of
// what changed, and the step floor for this phase (with its nudge and habit).
import { h, icon, fmt0, todayISO, toast } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, markStale, toDisplayW, wUnit, activitySource } from '../store.js';
import { pageHead, loading } from '../components.js';
import { addDays } from '../tdee.js';
import { mean } from '../stats.js';
import { stepFloor, stepRange, weeklySteps, stepAverage, dropDaytime } from '../daytime.js';

/** Roughly what moved expenditure between two windows. Exported for tests. */
export function expenditureSplit({ total, stepsBefore, stepsNow, kgBefore, kgNow, workMinBefore, workMinNow }) {
  const kg = kgNow || kgBefore || 80;
  const steps = stepsBefore != null && stepsNow != null ? (stepsNow - stepsBefore) * 0.00055 * kg : 0;
  const body = kgBefore != null && kgNow != null ? (kgNow - kgBefore) * 20 : 0;
  const work = workMinBefore != null && workMinNow != null ? ((workMinNow - workMinBefore) * 6) / 7 : 0;
  const other = total - steps - body - work;
  const r = (v) => Math.round(v / 5) * 5;
  return { steps: r(steps), body: r(body), work: r(work), other: r(other), total: r(total) };
}

export async function renderExpenditure(root) {
  root.replaceChildren(loading());
  await loadSummary();
  const { summary, model, settings } = state;
  const today = todayISO();
  const days = summary.days;
  const [hb, rem, ins] = await Promise.all([
    get('habits', { date: today, days: 7 }).catch(() => ({ habits: [] })),
    get('reminders/status').catch(() => null),
    get('insights/data', { from: addDays(today, -84), to: today }).catch(() => ({ days: {} })),
  ]);
  const refresh = () => render2();

  function render2() {
    const floor = stepFloor(settings);
    const range = stepRange(settings);
    const weeks = weeklySteps(days, 12);
    const expBy = Object.fromEntries(model.series.map(x => [x.date, x.expenditure]));
    const weekExp = weeks.map(w => (w.week ? mean(Array.from({ length: 7 }, (_, i) => expBy[addDays(w.week, i)] ?? null)) : null));
    const ago = model.series.filter(x => x.date <= addDays(today, -28) && x.expenditure != null).slice(-1)[0];
    const change = ago && model.expenditure != null ? model.expenditure - ago.expenditure : null;

    // A lose phase that started inside the 12 weeks gets a band on the chart.
    const ph = (state.phases || []).find(p => p.type === 'lose' && p.start <= today && (!p.end || p.end >= today));
    const phaseIdx = ph && weeks[0]?.week && ph.start > weeks[0].week ? weeks.findIndex(w => w.week && addDays(w.week, 6) >= ph.start) : -1;

    // The split: the week ending 4 weeks ago against the last 7 days.
    const idx = days.length - 1;
    const sBefore = stepAverage(days, 7, idx - 28), sNow = stepAverage(days, 7, idx);
    const kgAt = (d) => model.series.find(x => x.date === d)?.trend ?? null;
    const workMin = (fromD, toD) => {
      let m = 0;
      for (const [d, x] of Object.entries(ins.days)) if (d >= fromD && d <= toD) {
        m += (x.lifts || []).reduce((a, l) => a + (l.duration_min || 0), 0) + (x.cardio || []).reduce((a, c) => a + (c.duration_s || 0) / 60, 0);
      }
      return m;
    };
    const split = change != null ? expenditureSplit({ total: change, stepsBefore: sBefore, stepsNow: sNow, kgBefore: kgAt(addDays(today, -28)), kgNow: model.trendKg,
      workMinBefore: workMin(addDays(today, -35), addDays(today, -29)), workMinNow: workMin(addDays(today, -7), addDays(today, -1)) }) : null;
    const kgDrop = kgAt(addDays(today, -28)) != null && model.trendKg != null ? model.trendKg - kgAt(addDays(today, -28)) : null;
    const rows = split ? [
      ['Fewer steps', sBefore != null && sNow != null ? `${fmt0(Math.round(sBefore / 100) * 100)} to ${fmt0(Math.round(sNow / 100) * 100)} a day` : `No ${activitySource() || ''} steps yet`.replace('  ', ' '), split.steps],
      [kgDrop != null && kgDrop > 0 ? 'Heavier body' : 'Lighter body', kgDrop != null ? `Trend weight ${kgDrop <= 0 ? 'down' : 'up'} ${fmt0(Math.abs(toDisplayW(kgDrop)) * 10) / 10} ${wUnit()}` : 'Not enough weigh-ins', split.body],
      ['Workouts', 'Minutes trained, week against week', split.work],
      ['Other', 'Not explained by the watch', split.other],
    ] : [];
    if (rows.length && split.steps > 0) rows[0][0] = 'More steps';

    const chartEl = trendChart(weeks, weekExp, phaseIdx);
    const avg7 = stepAverage(days, 7);
    const slipping = avg7 != null && avg7 < floor;
    const stepsHabit = hb.habits.find(x => x.kind === 'steps');
    const nudgeOn = rem?.reminders?.steps?.on ?? true;

    const saveFloor = async (v) => {
      try {
        await post('settings', { step_floor: v });
        if (stepsHabit) await post('habits/save', { id: stepsHabit.id, name: `${fmt0(v)} steps`, kind: 'steps', slot: stepsHabit.slot, target: v, active: true });
        settings.step_floor = v; markStale(); dropDaytime();
        render2();
      } catch (e) { toast(e.message, 'error'); }
    };
    const toggleHabit = async (on) => {
      try {
        if (on) {
          const r = await post('habits/save', { id: stepsHabit?.id, name: `${fmt0(floor)} steps`, kind: 'steps', slot: stepsHabit?.slot || 'day', target: floor, active: true });
          if (!stepsHabit) hb.habits.push(r.habit); else Object.assign(stepsHabit, r.habit);
        } else if (stepsHabit) {
          await post('habits/save', { id: stepsHabit.id, name: stepsHabit.name, kind: 'steps', slot: stepsHabit.slot, target: stepsHabit.target, active: false });
          hb.habits = hb.habits.filter(x => x !== stepsHabit);
        }
        markStale();
      } catch (e) { toast(e.message, 'error'); }
    };

    root.replaceChildren(
      pageHead('Insights', 'What moved expenditure'),
      h('div', { class: 'stack', style: { maxWidth: '760px' } },
        h('section', { class: 'card', 'aria-label': 'Expenditure and steps, 12 weeks' },
          h('div', { class: 'card-head', style: { alignItems: 'flex-end' } },
            h('span', { class: 'stat' }, h('span', { class: 'label', style: { fontSize: '13px' } }, 'Expenditure estimate'),
              h('span', { class: 'num', style: { fontSize: '40px', color: 'var(--kcal)' } }, fmt0(model.expenditure), h('span', { class: 'unit' }, ' kcal'))),
            change != null ? h('span', { class: 'small', style: { fontWeight: 600 } }, `${change >= 0 ? '+' : '−'}${fmt0(Math.abs(change))} in 4 weeks`) : null),
          chartEl,
          h('div', { class: 'legend' },
            h('span', null, h('i', { style: { width: '14px', height: '3px', background: 'var(--kcal)' } }), 'Expenditure'),
            h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: 'var(--soft-primary)' } }), 'Steps, weekly average'))),
        rows.length ? h('section', { class: 'card', 'aria-label': 'What changed' },
          h('div', { class: 'card-head' }, h('h2', null, 'What changed, roughly'), h('span', { class: 'small muted' }, 'kcal a day')),
          ...rows.map(([n, sub, v]) => {
            const span = Math.min(50, (Math.abs(v) / 150) * 50);
            return h('div', { class: 'split-row' },
              h('span', { class: 'main' }, h('span', { class: 'title' }, n), h('span', { class: 'tiny muted' }, sub)),
              h('span', { class: 'split-track', role: 'img', 'aria-label': `${n}, ${v} kcal a day` },
                h('span', { class: 'split-mid', 'aria-hidden': 'true' }),
                h('span', { class: 'split-fill', style: { left: `${v < 0 ? 50 - span : 50}%`, width: `${span}%`, background: v < 0 ? 'var(--kcal)' : 'var(--primary)' } })),
              h('span', { class: 'num split-val' }, `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt0(Math.abs(v))}`));
          }),
          h('div', { class: 'kv', style: { borderTop: '1px solid var(--rule)', paddingTop: '10px' } }, h('span', { style: { fontWeight: 600 } }, 'Change in expenditure'),
            h('span', { class: 'num', style: { fontSize: '20px' } }, `${split.total >= 0 ? '+' : '−'}${fmt0(Math.abs(split.total))}`)),
          h('p', { class: 'note small' }, "The estimate itself still comes from what you eat and how your weight moves. This split uses your watch's steps and your training log to explain it.")) : null,
        h('section', { class: 'card', 'aria-label': 'Step floor' },
          h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Step floor for this phase'),
            avg7 != null ? h('span', { class: 'badge' + (slipping ? ' warn' : ' ok') }, slipping ? 'Slipping' : 'On track') : null),
          h('p', { class: 'note' }, 'People tend to move less without noticing while dieting. Holding a floor protects about 100 kcal a day of your deficit.'),
          h('p', { class: 'small muted tint-box' }, `Starts from your age. ${range.over60 ? 'From 60, the research points to 6,000 to 8,000 a day' : 'Under 60, the research points to 8,000 to 10,000 a day'}; benefits level off above that.`),
          h('div', { class: 'kv', style: { alignItems: 'center' } },
            h('span', { id: 'floor-label', style: { fontWeight: 600 } }, 'Daily floor'),
            h('span', { role: 'group', 'aria-labelledby': 'floor-label', style: { display: 'flex', alignItems: 'center', gap: '6px' } },
              h('button', { class: 'icon-btn bordered', 'aria-label': 'Lower floor by 500 steps', disabled: floor <= 2000, onclick: () => saveFloor(floor - 500) }, icon('minus')),
              h('span', { class: 'num', style: { minWidth: '76px', textAlign: 'center', fontSize: '26px' } }, fmt0(floor)),
              h('button', { class: 'icon-btn bordered', 'aria-label': 'Raise floor by 500 steps', disabled: floor >= 20000, onclick: () => saveFloor(floor + 500) }, icon('plus')))),
          settings.step_floor ? h('button', { class: 'btn sm ghost', style: { alignSelf: 'flex-start' }, onclick: () => saveFloor(null) }, 'Use the default for your age') : null,
          h('label', { class: 'check-row' },
            h('span', { class: 'main' }, h('span', { style: { fontWeight: 600 } }, 'Nudge me in the evening'), h('span', { class: 'tiny muted' }, `At ${rem?.reminders?.steps?.time ? clock(rem.reminders.steps.time) : '6 pm'}, only when I'm more than 1,000 short`)),
            h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: nudgeOn, onchange: async (e) => {
              try { await post('settings', { reminders: { steps: { on: e.target.checked } } }); } catch (err) { toast(err.message, 'error'); }
            } })),
          h('label', { class: 'check-row' },
            h('span', { class: 'main' }, h('span', { style: { fontWeight: 600 } }, 'Add it as a habit'), h('span', { class: 'tiny muted' }, 'Ticks itself off from the watch')),
            h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !!stepsHabit, onchange: (e) => toggleHabit(e.target.checked) })))));
  }
  render2();
}

function clock(hhmm) { const [hh, mm] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, hh, mm).toLocaleTimeString('en-US', { hour: 'numeric', minute: mm ? '2-digit' : undefined }).toLowerCase(); }

/** Weekly step bars with the weekly expenditure line on its own scale, and a band where a fat-loss phase began. */
function trendChart(weeks, exp, phaseIdx) {
  const W = 358, H = 170, n = weeks.length;
  const bw = (W - 8) / n;
  const sMax = Math.max(11000, ...weeks.map(w => w.steps || 0)) * 1.05;
  const ev = exp.filter(v => v != null);
  if (!ev.length && !weeks.some(w => w.steps != null)) return h('p', { class: 'empty small' }, `Not enough data yet.${activitySource() ? ` Steps come from ${activitySource()}.` : ''}`);
  const eLo = Math.min(...ev) - 40, eHi = Math.max(...ev) + 40;
  const svg = h('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `12 weeks of weekly step averages${ev.length ? ` and expenditure, from ${fmt0(ev[0])} to ${fmt0(ev[ev.length - 1])} kcal` : ''}` });
  if (phaseIdx > 0) {
    const x = 4 + phaseIdx * bw - 2;
    svg.append(h('rect', { x, y: 6, width: W - x, height: H - 30, fill: 'var(--warn-bg)', rx: 6 }));
    svg.append(h('text', { x: x + 6, y: 18, style: 'fill: var(--warn-ink); font-weight: 600' }, 'Fat loss'));
  }
  weeks.forEach((w, i) => {
    if (w.steps == null) return;
    const hgt = (w.steps / sMax) * (H - 44);
    svg.append(h('rect', { x: 4 + i * bw + bw * 0.18, y: H - 22 - hgt, width: bw * 0.64, height: hgt, rx: 3, fill: 'var(--soft-primary)' }));
  });
  const pts = exp.map((v, i) => (v == null ? null : [4 + i * bw + bw / 2, 24 + ((eHi - v) / (eHi - eLo || 1)) * (H - 60)])).filter(Boolean);
  if (pts.length > 1) svg.append(h('polyline', { points: pts.map(p => p.join(',')).join(' '), fill: 'none', stroke: 'var(--kcal)', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  if (pts.length) { const l = pts[pts.length - 1]; svg.append(h('circle', { cx: l[0], cy: l[1], r: 4, fill: 'var(--kcal)' })); }
  [0, Math.floor(n / 2), n - 1].forEach(i => { if (weeks[i]?.week) svg.append(h('text', { x: 4 + i * bw + bw / 2, y: H - 6, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' }, new Date(weeks[i].week + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))); });
  return svg;
}
