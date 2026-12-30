import { h, icon, fmt0, fmt1, signed, longDate, todayISO, recoveryColor, relDay, toast, timeAgo } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, markStale, fmtW, wUnit, toDisplayW, whoopOn, appleOn, activitySource } from '../store.js';
import { pageHead, calorieCard, whoopCard } from '../components.js';
import { loadDaytime, stepFloor, stepAverage, hasHealth } from '../daytime.js';
import { computeInsights } from './insights.js';
import { chart, sparkline, dateTicks } from '../charts.js';
import { openWeightSheet } from './weight.js';
import { openAddFood } from './food.js';
import { habitRow } from './habits.js';
import { drinksCard } from './drinks.js';
import { startHref, occTitle, clock } from './schedule.js';
import { deficitCard } from './deficit.js';

export async function render(root) {
  await loadSummary();
  const fastMod = state.summary?.fasting?.used || state.summary?.celebrate?.length ? await import('./fasting.js') : null;
  const today = todayISO();
  const { summary, model, targets, checkin, settings } = state;
  const days = summary.days;
  const tday = days[days.length - 1];
  const totals = { kcal: tday.kcal, protein: tday.protein, carbs: tday.carbs, fat: tday.fat, fiber: tday.fiber || 0 };
  const w = tday.whoop || days[days.length - 2]?.whoop || null;
  const recent7 = days.slice(-7).map(d => d.whoop?.recovery).filter(v => v != null);
  const avgRec = recent7.length ? recent7.reduce((a, b) => a + b, 0) / recent7.length : null;

  const healthOn = hasHealth(days.slice(-30));
  const [workoutsRes, hb, meds, jr, drinks, plan, daytime, extra, diary, out7, game] = await Promise.all([
    get('workouts', { from: days[Math.max(0, days.length - 14)].date, to: today }).catch(() => ({ workouts: [], whoop: [] })),
    get('habits', { date: today, days: 7 }).catch(() => null),
    get('health/items', { date: today }).catch(() => null),
    get('journal', { date: today }).catch(() => null),
    settings.drinks?.show?.length ? get('drinks', { date: today }).catch(() => null) : null,
    settings.schedule?.show_today !== false ? get('schedule', { from: today, to: today }).catch(() => null) : null,
    loadDaytime().catch(() => null),
    get('insights/data', { from: days[Math.max(0, days.length - 91)].date, to: today }).catch(() => null),
    get('diary', { date: today }).catch(() => null),
    get('output', { from: days[Math.max(0, days.length - 7)].date, to: today }).catch(() => null),
    settings.game?.on ? get('game').catch(() => null) : null,
  ]);
  const s28 = model.series.slice(-28);
  const s56 = model.series.slice(-56);

  const logFood = () => openAddFood({ date: today, meal: guessMeal(settings), onDone: () => rerender(root) });

  const head = pageHead(longDate(today), 'Today', [
    whoopOn() && w?.recovery != null ? h('a', { class: 'chip-btn phone-only', href: '#/whoop', 'aria-label': `Recovery ${w.recovery} percent, open WHOOP details` },
      h('span', { class: 'dot', style: { background: recoveryColor(w.recovery) }, 'aria-hidden': 'true' }), `Recovery ${w.recovery}%`) : null,
    appleOn() && summary.health_sync_at ? h('a', { class: 'chip-btn sync-chip', href: '#/settings/sync', 'aria-label': `Apple Health synced ${timeAgo(summary.health_sync_at)}, open sync settings` },
      icon('check', 14), `Watch synced ${syncTime(summary.health_sync_at)}`) : null,
    h('a', { class: 'icon-btn phone-only', href: '#/settings', 'aria-label': 'Settings' }, icon('settings')),
    h('button', { class: 'btn sm desk-only', onclick: () => openWeightSheet({ onDone: () => rerender(root) }) }, 'Log weight'),
    h('a', { class: 'btn sm desk-only', href: '#/train/new' }, 'Start workout'),
    h('button', { class: 'btn sm primary desk-only', onclick: logFood }, 'Log food'),
  ]);

  const kcalCard = calorieCard(totals, targets, {
    class: 'grow-3',
    expenditure: model.expenditure,
    action: h('button', { class: 'btn primary block phone-only', onclick: logFood }, icon('plus', 18), 'Log food'),
  });

  // Shown until the expenditure estimate has enough of your own data (7 finished logged days and a
  // weigh-in), unless you hide it.
  const firstRun = !model.hasData && !settings.intro_dismissed;
  const weighed = model.trendKg != null;
  const daysDone = Math.min(model.loggedDays, 7);
  const step = (done, text) => h('li', { class: 'intro-step' + (done ? ' done' : '') },
    h('span', { class: 'intro-tick', 'aria-hidden': 'true' }, done ? icon('check', 14) : null), h('span', null, text, done ? h('span', { class: 'sr' }, ' (done)') : null));
  const intro = firstRun ? h('section', { class: 'card', 'aria-label': 'Getting started' },
    h('div', { class: 'card-head', style: { alignItems: 'center' } },
      h('h2', null, 'Getting started'),
      h('button', { class: 'icon-btn', 'aria-label': 'Hide getting started', onclick: async (e) => {
        e.currentTarget.closest('section').remove();
        try { await post('settings', { intro_dismissed: true }); state.settings.intro_dismissed = true; } catch (err) { toast(err.message, 'error'); }
      } }, icon('close'))),
    h('p', { class: 'note' }, 'Your expenditure estimate switches from a formula to your own data once you have:'),
    h('ul', { class: 'intro-steps' },
      step(weighed, weighed ? 'At least one weigh-in' : 'Log your weight (each morning is best)'),
      step(daysDone >= 7, `7 finished days of food logged: ${daysDone} of 7 so far`)),
    h('p', { class: 'note small' }, "Today counts once it's over. Days you didn't log fully can be marked Leave out in the food log so they don't skew the estimate."),
    h('div', { class: 'row' },
      weighed ? null : h('button', { class: 'btn sm', onclick: () => openWeightSheet({ onDone: () => rerender(root) }) }, 'Log weight'),
      h('a', { class: 'btn sm', href: '#/settings' }, 'Set your goal'))) : null;

  // Phone: two small cards with sparklines.
  const smallCards = h('div', { class: 'grid-2 phone-only' },
    h('a', { class: 'card', href: '#/progress', style: { textDecoration: 'none', color: 'inherit', gap: '4px' }, 'aria-label': 'Expenditure' },
      h('span', { class: 'small muted', style: { fontWeight: 500 } }, 'Expenditure'),
      h('span', { class: 'num', style: { fontSize: '34px' } }, fmt0(model.expenditure)),
      h('span', { class: 'small muted' }, weekChangeText(model)),
      sparkline(s28.map(s => s.expenditure), 'var(--kcal)', 'Expenditure over the last 4 weeks')),
    h('a', { class: 'card', href: '#/weight', style: { textDecoration: 'none', color: 'inherit', gap: '4px' }, 'aria-label': 'Trend weight' },
      h('span', { class: 'small muted', style: { fontWeight: 500 } }, 'Trend weight'),
      h('span', { class: 'num', style: { fontSize: '34px' } }, fmtW(model.trendKg), h('span', { class: 'unit' }, ` ${wUnit()}`)),
      h('span', { class: 'small muted' }, model.weeklyChangeKg == null ? 'Log weight daily' : `${model.weeklyChangeKg <= 0 ? 'down' : 'up'} ${fmt1(Math.abs(toDisplayW(model.weeklyChangeKg)))} ${wUnit()}/week`),
      sparkline(s28.map(s => toDisplayW(s.trend)), 'var(--ink)', 'Trend weight over the last 4 weeks')));

  // Desktop: full charts.
  const wDates = s56.map(s => s.date);
  const weightChart = h('section', { class: 'card grow-3 desk-only', style: { flexDirection: 'column' }, 'aria-label': 'Weight trend' },
    h('div', { class: 'card-head' }, h('h2', null, 'Weight, last 8 weeks'),
      h('span', { class: 'muted', style: { fontSize: '14px' } }, h('strong', { style: { color: 'var(--ink)', fontWeight: 600 } }, `${fmtW(model.trendKg)} ${wUnit()}`), ' trend, ', weeklyRateText(model))),
    chart({ n: s56.length, w: 640, h: 220, dots: [{ values: s56.map(s => toDisplayW(s.weight)) }],
      lines: [{ values: s56.map(s => toDisplayW(s.trend)), color: 'var(--primary)', endDot: true }],
      xLabels: dateTicks(wDates), yFormat: (v) => fmt0(v), label: 'Scale weights and smoothed trend over 8 weeks' }));

  const s84 = model.series.slice(-84);
  const whoopKcal = days.slice(-84).map(d => d.whoop?.kcal ?? null);
  const hasWhoopKcal = whoopKcal.some(v => v != null);
  const last14Whoop = days.slice(-15, -1).map(d => d.whoop?.kcal).filter(v => v != null);
  const expChart = h('section', { class: 'card grow-2 desk-only', style: { flexDirection: 'column' }, 'aria-label': 'Expenditure' },
    h('h2', null, 'Expenditure'),
    h('div', { style: { display: 'flex', gap: '28px' } },
      h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '34px', color: 'var(--kcal)' } }, fmt0(model.expenditure)), h('span', { class: 'label', style: { fontSize: '13px' } }, 'adaptive estimate')),
      last14Whoop.length ? h('div', { class: 'stat' }, h('span', { class: 'num muted', style: { fontSize: '34px' } }, fmt0(avg(last14Whoop))), h('span', { class: 'label', style: { fontSize: '13px' } }, 'WHOOP, 14-day avg')) : null),
    chart({ n: s84.length, w: 400, h: 180, lines: [
      ...(hasWhoopKcal ? [{ values: smooth(whoopKcal, 7), color: 'var(--dot)', width: 2, dash: '5 4' }] : []),
      { values: s84.map(s => s.expenditure), color: 'var(--kcal)' }],
      xLabels: dateTicks(s84.map(s => s.date), 3), yFormat: fmt0, label: 'Adaptive expenditure estimate over 12 weeks' + (hasWhoopKcal ? ', with WHOOP calories for comparison' : '') }),
    h('p', { class: 'note small' }, 'Targets use the adaptive estimate, which comes from your intake and weight trend.' + (hasWhoopKcal ? " WHOOP's number is shown for comparison." : '')));

  const d14 = days.slice(-14);
  const logged14 = d14.slice(0, -1).filter(d => d.entries > 0);
  const intakeChart = h('section', { class: 'card grow-3 desk-only', style: { flexDirection: 'column' }, 'aria-label': 'Intake, last 14 days' },
    h('div', { class: 'card-head' }, h('h2', null, 'Intake, last 14 days'),
      h('span', { class: 'muted', style: { fontSize: '14px' } }, logged14.length ? `Avg ${fmt0(avg(logged14.map(d => d.kcal)))} kcal, ${logged14.length} of ${d14.length - 1} days logged` : 'No days logged yet')),
    chart({ n: d14.length, w: 640, h: 170, yMin: 0,
      bars: [{ values: d14.map(d => (d.entries > 0 ? d.kcal : null)), colorFn: (v, i) => (i === d14.length - 1 ? 'var(--soft-kcal)' : 'var(--kcal)'), emptyColor: 'var(--ground)' }],
      hline: { value: targets.kcal }, xLabels: dateTicks(d14.map(d => d.date), 3), yFormat: fmt0,
      label: `Daily intake for 14 days against the ${fmt0(targets.kcal)} calorie target` }));

  const sessions = [
    ...workoutsRes.workouts.map(wk => ({ date: wk.date, name: wk.name, meta: `${relDay(wk.date)}${wk.duration_min ? `, ${wk.duration_min} min` : ''}, ${wk.set_count} sets`, href: `#/train/${wk.id}` })),
    ...workoutsRes.whoop.filter(x => !/strength|weightlifting|functional/i.test(x.sport || '')).map(x => ({ date: x.date, name: x.sport, meta: `${relDay(x.date)}, from WHOOP`, strain: x.strain })),
  ].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);
  const strainByDate = Object.fromEntries(workoutsRes.whoop.map(x => [x.date, x.strain]));
  const trainingCard = h('section', { class: 'card grow-2', 'aria-label': 'Training' },
    h('div', { class: 'card-head' }, h('h2', null, 'Training'), h('span', { class: 'muted', style: { fontSize: '14px' } }, `${workoutsRes.workouts.filter(x => x.date > days[days.length - 8].date).length} sessions this week`)),
    sessions.length
      ? h('div', { class: 'list' }, sessions.map(s => h(s.href ? 'a' : 'div', { class: 'list-row', href: s.href, style: { textDecoration: 'none', color: 'inherit' } },
          h('div', { class: 'main' }, h('span', { class: 'title' }, s.name), h('span', { class: 'small muted' }, s.meta)),
          (s.strain ?? strainByDate[s.date]) != null ? h('div', { class: 'stat', style: { alignItems: 'flex-end' } }, h('span', { style: { fontWeight: 600 } }, fmt1(s.strain ?? strainByDate[s.date])), h('span', { class: 'tiny muted' }, 'WHOOP strain')) : null)))
      : h('p', { class: 'note' }, 'No sessions in the last two weeks.'),
    h('a', { class: 'btn sm', href: '#/train/new', style: { alignSelf: 'flex-start' } }, 'Start workout'));

  // Habits: progress plus the next few that aren't done.
  const buildHabits = () => hb && hb.habits.length ? (() => {
    const list = hb.habits;
    const done = list.filter(x => x.done).length;
    const todo = list.filter(x => !x.done).slice(0, 4);
    return h('section', { class: 'card grow-2', 'aria-label': 'Habits' },
      h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Habits'), h('a', { href: '#/habits', style: { fontWeight: 600, fontSize: '14px' } }, `${done} of ${list.length} done`)),
      h('div', { class: 'habit-segs', role: 'img', 'aria-label': `${done} of ${list.length} habits done` }, list.map((x, i) => h('div', { class: i < done ? 'on' : '' }))),
      todo.length ? h('div', { class: 'list' }, todo.map(x => habitRow(x, today, () => rerender(root))))
        : h('p', { class: 'note' }, 'Everything is done for today.'));
  })() : null;
  const habitsCard = buildHabits();

  // Meds and supplements: one pill per dose due today, tap to mark taken.
  const PART = { morning: 'morning', midday: 'midday', evening: 'evening', bedtime: 'bedtime', any: '' };
  const medsCard = meds && meds.items.some(i => i.doses.length) ? (() => {
    const box = h('div', { class: 'pills' });
    const draw = (items) => box.replaceChildren(...items.flatMap(i => i.doses.map(d => h('button', { class: 'pill med-pill', 'aria-pressed': String(!!d.taken_at),
      'aria-label': `${i.name}${i.doses.length > 1 ? `, ${PART[d.part] || `dose ${d.slot + 1}`}` : ''}, ${d.taken_at ? 'taken' : 'not taken'}`, onclick: async () => {
        try { const r = await post('health/dose', { item_id: i.id, date: today, slot: d.slot, taken: !d.taken_at }); draw(r.items); }
        catch (e) { toast(e.message, 'error'); }
      } }, d.taken_at ? icon('check', 16) : null, i.name, i.doses.length > 1 ? h('span', { class: 'muted', style: { fontWeight: 500 } }, ` ${PART[d.part] || d.slot + 1}`) : null))));
    draw(meds.items);
    return h('section', { class: 'card grow-2', 'aria-label': 'Medications and supplements' },
      h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Meds and supplements'), h('a', { href: '#/health/meds', style: { fontWeight: 600, fontSize: '14px' } }, 'All')),
      box);
  })() : null;

  // Water, caffeine and alcohol. A water habit, if there is one, updates when water changes.
  const drinksEl = drinks ? drinksCard(today, drinks, {
    inRow: true,
    onRefresh: () => rerender(root),
    onChange: () => {
      if (!hb?.habits.some(x => x.kind === 'water')) return;
      get('habits', { date: today, days: 7 }).then(r => {
        hb.habits = r.habits;
        const old = root.querySelector('section[aria-label="Habits"]');
        const fresh = buildHabits();
        if (old && fresh) old.replaceWith(fresh);
      }).catch(() => {});
    },
  }) : null;

  const plannedToday = plan?.occurrences || [];
  // Activity from WHOOP (or Apple Health when it's on): steps against your floor, active energy, exercise minutes, resting heart rate.
  const ah = tday.ah || {};
  const floor = stepFloor(settings);
  const avg7 = stepAverage(days, 7);
  const weekMins = (daytime?.active?.week || []).reduce((a, d) => a + (d.minutes || 0), 0);
  const rhrNormal = daytime?.rhr?.normal;
  const rhrDelta = ah.rhr != null && rhrNormal ? Math.round(ah.rhr - rhrNormal.median) : null;
  const short = ah.steps != null ? Math.max(0, floor - ah.steps) : null;
  const statBox = (v, l) => h('span', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '22px' } }, v), h('span', { class: 'label' }, l));
  const src = activitySource();
  const activityCard = healthOn ? h('section', { class: 'card activity-card', 'aria-label': `Activity from ${src}` },
    h('div', { class: 'card-head' }, h('h2', null, 'Activity'), h('span', { class: 'small muted' }, `from ${src}`)),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' } },
        h('span', { class: 'num', style: { fontSize: '34px', lineHeight: 1 } }, ah.steps != null ? fmt0(ah.steps) : '-', h('span', { class: 'unit' }, ' steps')),
        h('span', { class: 'small muted' }, `floor ${fmt0(floor)}`)),
      h('div', { class: 'meter', role: 'img', 'aria-label': `${fmt0(ah.steps || 0)} of a ${fmt0(floor)} step floor`, style: { height: '8px' } },
        h('div', { style: { width: `${Math.min(100, ((ah.steps || 0) / floor) * 100)}%`, background: 'var(--primary)' } }))),
    h('div', { class: 'grid-3', style: { borderTop: '1px solid var(--rule)', paddingTop: '12px' } },
      statBox(ah.active_kcal != null ? fmt0(ah.active_kcal) : '-', 'Active kcal'),
      statBox(ah.exercise_min != null ? `${fmt0(ah.exercise_min)} min` : '-', 'Exercise'),
      statBox(ah.rhr != null ? `${fmt0(ah.rhr)} bpm` : '-', rhrDelta ? `Resting HR, ${rhrDelta > 0 ? '+' : '−'}${Math.abs(rhrDelta)}` : 'Resting HR')),
    outputRow(out7, plannedToday),
    avg7 != null && avg7 < floor ? h('a', { class: 'callout warn', href: '#/insights/expenditure' },
      icon('torch', 18),
      h('span', { class: 'main small inline' }, 'Your 7-day step average is ', h('b', null, fmt0(avg7)), `, under your floor${state.phase?.type === 'lose' ? ' for this fat-loss phase' : ''}.`,
        short ? ` About ${fmt0(Math.ceil(short / 10) * 10)} more today ${ah.steps >= avg7 ? 'keeps it climbing' : 'reaches it'}.` : '')) : null,
    daytime?.active?.week ? h('span', { class: 'small muted' }, `This week: ${fmt0(weekMins)} active minutes of the 150 guideline`) : null)
    : appleOn() ? h('a', { class: 'card linkish', href: '#/settings/sync', 'aria-label': 'Set up Apple Health', style: { textDecoration: 'none', color: 'inherit', gap: '6px' } },
      h('h2', null, 'Activity'),
      h('span', { class: 'small muted' }, 'Bring in steps, active energy, exercise minutes and heart rate from your Apple Watch with one iPhone Shortcut.'),
      h('span', { class: 'small', style: { fontWeight: 600, color: 'var(--primary)' } }, 'Set up Apple Health'))
    : whoopOn() && !summary.whoop?.connected ? h('a', { class: 'card linkish', href: '#/settings', 'aria-label': 'Connect WHOOP', style: { textDecoration: 'none', color: 'inherit', gap: '6px' } },
      h('h2', null, 'Activity'),
      h('span', { class: 'small muted' }, 'Bring in steps, recovery, sleep, strain and workouts from your WHOOP.'),
      h('span', { class: 'small', style: { fontWeight: 600, color: 'var(--primary)' } }, 'Connect WHOOP'))
    : null;

  // The strongest pattern from Insights.
  let topInsight = null;
  try {
    if (extra) topInsight = computeInsights({ summaryDays: days.slice(-91), extra: extra.days, daytime, model, settings, today, phase: state.phase }).find(i => i.strength !== 'none') || null;
  } catch (e) { console.error(e); }
  const insightCard = topInsight ? h('a', { class: 'card insight-mini', href: topInsight.href || '#/insights', 'aria-label': `Insight: ${topInsight.title} Open Insights` },
    h('span', { class: 'eyebrow-orange' }, topInsight.flag ? 'Heads-up' : 'Insight'),
    h('span', { class: 'insight-mini-title' }, topInsight.title),
    h('span', { class: 'small on-deep-muted' }, 'More patterns in Insights')) : null;

  const journalCard = h('a', { class: 'linkcard', href: '#/journal', style: { flex: '1 1 260px' } },
    h('span', { style: { display: 'flex', alignItems: 'center', gap: '14px' } },
      h('span', { class: 'journal-ic', 'aria-hidden': 'true' }, icon('journal')),
      h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
        h('span', { style: { fontWeight: 600 } }, 'Journal'),
        h('span', { class: 'small muted' }, jr?.entry ? 'Today’s entry is saved. Add to it?' : 'How did today go?'))),
    icon('right', 20));

  // Today's scheduled training, with Start (or a tick once it's done).
  const planned = plan?.occurrences || [];
  const planCard = planned.length ? h('section', { class: 'card', 'aria-label': "Today's training", style: { gap: 0 } },
    h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, "Today's training"), h('a', { class: 'small', href: '#/train' }, 'Train')),
    h('div', { class: 'list' }, planned.map(o => h('div', { class: 'list-row' },
      h('span', { class: `act-ic sm k-${o.kind === 'strength' ? 'lift' : o.kind === 'cardio' ? 'cardio' : 'stretch'}`, 'aria-hidden': 'true' }, icon(o.kind === 'strength' ? 'train' : o.kind === 'cardio' ? 'run' : 'stretch')),
      h('div', { class: 'main' }, h('span', { class: 'title' }, occTitle(o)), h('span', { class: 'small muted' }, [o.time ? clock(o.time) : null, o.done ? 'Done' : null].filter(Boolean).join(', ') || 'Today')),
      o.done ? h('span', { class: 'done-tick', 'aria-label': 'Done' }, icon('check', 18)) : h('a', { class: 'btn sm', href: startHref(o) }, 'Start')))),
    fuelTip(planned, daytime, diary)) : null;

  const checkinLink = h('a', { class: 'linkcard', href: '#/progress' },
    h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
      h('span', { style: { fontWeight: 600 } }, checkin.due ? 'Your weekly check-in is ready' : settings.program === 'manual' ? 'Progress and check-ins' : `Weekly check-in is ${relDay(checkin.next) === 'Today' ? 'today' : weekdayName(checkin.next)}`),
      h('span', { class: 'small muted' }, `${days.slice(-8, -1).filter(d => d.entries > 0).length} of 7 days logged this week`)),
    icon('right', 20));

  const fastCard = fastMod ? fastMod.todayCard(summary.fasting, () => { markStale(); render(root); }) : null;
  if (fastMod && summary.celebrate?.length) fastMod.showCelebrations(summary.celebrate);
  root.replaceChildren(
    head,
    h('div', { class: 'stack' },
      intro,
      checkin.due ? checkinLink : null,
      deficitCard({ where: 'today' }),
      h('div', { class: 'row' }, kcalCard, whoopOn() ? h('div', { class: 'grow-2', style: { display: 'flex' } }, whoopCard(w, summary.whoop, avgRec)) : h('div', { class: 'grow-2', style: { display: 'flex', flexDirection: 'column' } }, activityCard)),
      // With WHOOP on, recovery and sleep take the slot beside calories and Activity gets its own row.
      whoopOn() && activityCard ? h('div', { class: 'row' }, activityCard) : null,
      planCard,
      fastCard,
      gameCard(game),
      insightCard,
      habitsCard || medsCard ? h('div', { class: 'row' }, habitsCard, medsCard) : null,
      drinksEl ? h('div', { class: 'row' }, drinksEl) : null,
      smallCards,
      h('div', { class: 'row' }, journalCard),
      h('div', { class: 'row desk-only' }, weightChart, expChart),
      h('div', { class: 'row' }, intakeChart, trainingCard),
      checkin.due ? null : checkinLink));
  root.querySelector('.whoop-card')?.style.setProperty('flex', '1');
  root.querySelector('.activity-card')?.style.setProperty('flex', '1');
}

/** "9:12 pm" today, "yesterday" or a date for older syncs. */
function syncTime(unix) {
  const d = new Date(unix * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase() : timeAgo(unix);
}

/** Before a lifting session today: what your own logs say about carbs beforehand. Shown only when the pattern holds. */
function fuelTip(planned, daytime, diary) {
  const lift = planned.find(o => o.kind === 'strength' && !o.done);
  const cb = daytime?.fueling?.carbs_before;
  if (!lift || !cb || cb.high.n < 5 || cb.low.n + cb.mid.n < 5 || cb.high.pct == null || cb.high.pct < 1.5) return null;
  const since = Date.now() / 1000 - 3 * 3600;
  const carbs = (diary?.entries || []).filter(e => Number(e.created_at) >= since).reduce((a, e) => a + (e.carbs || 0), 0);
  return h('a', { class: 'callout', href: '#/insights/fueling' }, icon('torch', 18),
    h('span', { class: 'main small inline' }, `Your top sets run about ${fmt1(cb.high.pct).replace('.0', '')}% heavier with 40 g+ carbs in the 3 hours before. ${fmt0(carbs)} g in the last 3 hours.`));
}

/** This week's challenges and the goals you pinned to Today. */
function gameCard(game) {
  if (!game) return null;
  const wk = game.state.week;
  const items = (wk?.items || []).filter(it => game.challenges.find(c => c.id === it.id)?.show_today);
  const goals = game.goals.filter(g => g.status === 'active' && g.show_today).slice(0, 2);
  if (!items.length && !goals.length) return null;
  const left = wk ? Math.max(0, wk.needed - wk.met) : 0;
  return h('a', { class: 'card linkish game-today', href: '#/goals' + (items.length ? '/challenges' : ''), 'aria-label': 'Goals and challenges' },
    h('div', { class: 'card-head' }, h('h2', null, items.length ? "This week's challenges" : 'Goals'),
      wk && wk.total ? h('span', { class: 'small muted' }, `${wk.met} of ${wk.total} met · ${game.state.streak} week${game.state.streak === 1 ? '' : 's'} in a row`) : null),
    game.state.comeback ? h('span', { class: 'small', style: { fontWeight: 600, color: 'var(--primary)' } }, 'Comeback week: make this week count and the streak carries on.') : null,
    items.length ? h('div', { class: 'game-chips' }, items.map(it => h('span', { class: 'game-chip ' + (it.met ? 'met' : it.possible ? '' : 'out') },
      it.met ? icon('check', 14) : null, `${it.name.replace(/, \d days a week$| a week$/, '')}: ${it.metric === 'steps_avg' ? fmt0(it.value) : `${fmt0(it.value)}/${fmt0(it.needed)}`}`))) : null,
    wk && wk.total && wk.met < wk.needed && wk.possible ? h('span', { class: 'small muted' }, `${left} more to make this week count.`) : null,
    goals.length ? h('div', { class: 'stack', style: { gap: '8px' } }, goals.map(g => h('div', { class: 'goal-mini' },
      h('div', { class: 'card-head' }, h('span', { style: { fontWeight: 600 } }, g.name), h('span', { class: 'tag ' + (g.state === 'behind' ? 'warn' : 'ok') }, { ahead: 'Ahead', on_pace: 'On pace', behind: 'Behind', waiting: 'No data yet', hit: 'Hit' }[g.state] || '')),
      h('span', { class: 'meter goal-meter' }, h('span', { style: { width: `${g.pct}%` } }))))) : null);
}

function rerender(root) { state.stale = true; render(root); }
function avg(a) { return a.reduce((x, y) => x + y, 0) / a.length; }
function smooth(vals, k) {
  return vals.map((v, i) => {
    const win = vals.slice(Math.max(0, i - k + 1), i + 1).filter(x => x != null);
    return v == null && !win.length ? null : win.length ? avg(win) : null;
  });
}
function weekChangeText(model) {
  const s = model.series.filter(x => x.expenditure != null);
  if (s.length < 8) return 'kcal/day, starting estimate';
  const d = s[s.length - 1].expenditure - s[s.length - 8].expenditure;
  return `kcal/day, ${Math.abs(d) < 5 ? 'steady' : (d > 0 ? 'up ' : 'down ') + fmt0(Math.abs(d))} this week`;
}
function weeklyRateText(model) {
  if (model.weeklyChangeKg == null) return 'log daily to see your rate';
  return `${signed(toDisplayW(model.weeklyChangeKg))} ${wUnit()}/wk`;
}
function weekdayName(iso) { return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' }); }
export function guessMeal(settings) {
  const meals = settings?.meals || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
  const hr = new Date().getHours();
  const idx = hr < 10 ? 0 : hr < 15 ? 1 : hr < 21 ? 2 : 3;
  return meals[Math.min(idx, meals.length - 1)];
}

/** Output so far today, and what a planned session should add. */
function outputRow(o, planned) {
  if (!o?.days?.length) return null;
  const d = o.days[o.days.length - 1];
  const past = o.days.slice(0, -1).filter(x => x.load > 0);
  const avg = past.length ? past.reduce((a, x) => a + x.output, 0) / past.length : null;
  const band = (v) => (v < 10 ? 'Light' : v < 14 ? 'Moderate' : v < 18 ? 'Hard' : 'All out');
  const next = planned.find(p => !p.done && p.kind !== 'stretch');
  const C = 2 * Math.PI * 21;
  return h('a', { class: 'out-mini', href: '#/train/output', 'aria-label': `Output so far ${fmt1(d.output)}, ${band(d.output)}. Open Output.` },
    h('svg', { width: 52, height: 52, viewBox: '0 0 52 52', 'aria-hidden': 'true', style: { flex: 'none' } },
      h('circle', { cx: 26, cy: 26, r: 21, fill: 'none', stroke: 'var(--output-3)', 'stroke-width': 7 }),
      h('circle', { cx: 26, cy: 26, r: 21, fill: 'none', stroke: 'var(--output)', 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-dasharray': `${(C * Math.min(1, d.output / 21)).toFixed(1)} ${C.toFixed(1)}`, transform: 'rotate(-90 26 26)' }),
      h('text', { x: 26, y: 31, 'text-anchor': 'middle', style: 'font: 700 16px var(--display); fill: var(--ink)' }, fmt1(d.output))),
    h('span', { class: 'main' }, h('span', { style: { fontWeight: 600 } }, `Output so far, ${band(d.output)}`),
      h('span', { class: 'small muted' }, [next ? `${next.title || 'Your session'} is still to come.` : null, avg != null ? `7-day average ${fmt1(avg)}.` : null].filter(Boolean).join(' '))),
    icon('right', 18));
}
