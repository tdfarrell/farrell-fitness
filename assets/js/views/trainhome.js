// Train overview: what's next, this week, 12-week trends, a month calendar, recent sessions and records.
import { h, icon, fmt0, fmt1, todayISO, shortDate, relDay, openSheet, recoveryColor, relDayLc } from '../ui.js';
import { get } from '../api.js';
import { state, loadSummary, wUnit, toDisplayW, liftDisplay, whoopOn, appleOn } from '../store.js';
import { loadDaytime } from '../daytime.js';
import { pageHead } from '../components.js';
import { chart, dateTicks } from '../charts.js';
import { addDays } from '../tdee.js';
import { fmtHold } from '../hold.js';
import { mean, monthCells, monthName, addMonths, monthStart, weekStart } from '../stats.js';
import { trainSwitch, fmtDist, fmtDur, fmtPace, toDist, distUnit, SETTING_NAME } from './cardio.js';
import { loadSchedule, startHref, moveSheet, skipOcc, editSchedule, occTitle, whenText, clock, KIND_LABEL } from './schedule.js';

let measure = 'volume';
let month = null;

export async function render(root) {
  await loadSummary();
  const { summary, settings } = state;
  const today = todayISO();
  month ??= monthStart(today);
  const from = [addDays(today, -120), month].sort()[0];
  const ws0 = weekStart(today);
  const schFrom = [month, ws0].sort()[0];
  const monthEnd = addDays(addMonths(month, 1), -1);
  const schTo = [monthEnd, addDays(today, 28)].sort()[1];
  const [data, stats, rt, sch, st, day, ana] = await Promise.all([
    get('insights/data', { from, to: today }),
    get('training/stats', { from: addDays(today, -84) }),
    get('routines'),
    loadSchedule(schFrom, schTo).catch(() => ({ schedule: [], occurrences: [] })),
    get('stretch').catch(() => ({ routines: [] })),
    loadDaytime().catch(() => null),
    get('training/analytics').catch(() => null),
  ]);
  // Expected Output for a routine: the median of its last four sessions.
  const expected = (name) => {
    const v = (ana?.sessions || []).filter(x => x.name === name).slice(-4).map(x => x.output).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : null;
  };
  const occs = sch.occurrences;
  const stretchName = Object.fromEntries(st.routines.map(r => [r.id, r.name]));
  const upcoming = occs.filter(o => !o.done && o.date >= today);
  const refresh = () => render(root);
  const byDay = data.days;
  const tday = summary.days[summary.days.length - 1];
  const recovery = whoopOn() ? tday.whoop?.recovery ?? null : null;
  // Heads-up for the next session: resting HR above your normal, and lifts that have stalled.
  const fatigue = fatigueNote(day);

  // Next routine: the one you've gone longest without.
  const lastDone = {};
  for (const [d, x] of Object.entries(byDay)) for (const l of x.lifts || []) if (!lastDone[l.name] || lastDone[l.name] < d) lastDone[l.name] = d;
  const durations = {};
  for (const x of Object.values(byDay)) for (const l of x.lifts || []) if (l.duration_min) (durations[l.name] ??= []).push(l.duration_min);
  const routines = rt.routines.map(r => ({ ...r, last: lastDone[r.name] || null }))
    .sort((a, b) => (a.last || '') < (b.last || '') ? -1 : (a.last || '') > (b.last || '') ? 1 : a.name.localeCompare(b.name));
  const next = routines[0];
  const nextOcc = upcoming[0];
  const schCtx = { routines: rt.routines, stretch: st.routines, onDone: refresh };
  const occDesc = (o) => {
    if (o.kind === 'strength') {
      const r = rt.routines.find(x => x.id === o.ref_id);
      return [r ? [r.exercise_ids.length ? `${r.exercise_ids.length} exercise${r.exercise_ids.length === 1 ? '' : 's'}` : null, (r.blocks || []).length ? `${r.blocks.length} circuit${r.blocks.length === 1 ? '' : 's'}` : null].filter(Boolean).join(' + ') : null, durations[o.title] ? `about ${fmt0(mean(durations[o.title]))} min` : null].filter(Boolean).join(', ');
    }
    if (o.kind === 'cardio') return o.setting ? SETTING_NAME[o.setting] : 'Cardio';
    return 'Stretching';
  };
  const extras = (o) => [o.warmup_id && stretchName[o.warmup_id] ? `${stretchName[o.warmup_id]} first` : null, o.cooldown_id && stretchName[o.cooldown_id] ? `then ${stretchName[o.cooldown_id]}` : null].filter(Boolean).join(', ');
  const nextCard = nextOcc ? h('section', { class: 'card next-up', 'aria-label': 'Next scheduled workout' },
    h('div', { class: 'card-head', style: { alignItems: 'flex-start' } },
      h('span', { class: 'eyebrow-orange' }, 'Next scheduled workout'),
      h('span', { class: 'small on-deep-muted' }, whenText(nextOcc))),
    h('div', { class: 'card-head', style: { alignItems: 'flex-start' } },
      h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
        h('span', { class: 'num', style: { fontSize: '32px' } }, occTitle(nextOcc)),
        h('span', { class: 'small on-deep-muted' }, [occDesc(nextOcc), extras(nextOcc)].filter(Boolean).join('. '))),
      recovery != null ? h('a', { class: 'recovery-chip', href: '#/whoop', 'aria-label': `Recovery ${recovery} percent` },
        h('span', { class: 'num', style: { fontSize: '30px', color: recovery >= 67 ? 'var(--deep-green)' : recoveryColor(recovery) } }, `${recovery}%`),
        h('span', { class: 'tiny on-deep-muted' }, 'recovery')) : null),
    recovery != null && recovery < 34 && nextOcc.date === today ? h('p', { class: 'small on-deep-muted' }, 'Recovery is low today. A lighter session, or moving this one, may suit you better.') : null,
    fatigue && nextOcc.date === today ? h('p', { class: 'small on-deep-muted fatigue-note' }, h('span', { class: 'fn-dot', 'aria-hidden': 'true' }), fatigue) : null,
    expectRow(expected(occTitle(nextOcc)), ana),
    h('div', { class: 'next-actions three' },
      h('a', { class: 'btn kcal', href: startHref(nextOcc) }, 'Start'),
      h('button', { class: 'btn outline-light', onclick: () => moveSheet(nextOcc, refresh) }, 'Move'),
      h('button', { class: 'btn outline-light', onclick: () => skipOcc(nextOcc, refresh) }, 'Skip')))
    : next ? h('section', { class: 'card next-up', 'aria-label': 'Next up' },
    h('div', { class: 'card-head', style: { alignItems: 'flex-start' } },
      h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
        h('span', { class: 'small on-deep-muted' }, routines.length > 1 ? 'Next in your rotation' : 'Your routine'),
        h('span', { class: 'num', style: { fontSize: '32px' } }, next.name),
        h('span', { class: 'small on-deep-muted' }, [[next.exercise_ids.length ? `${next.exercise_ids.length} exercise${next.exercise_ids.length === 1 ? '' : 's'}` : null, (next.blocks || []).length ? `${next.blocks.length} circuit${next.blocks.length === 1 ? '' : 's'}` : null].filter(Boolean).join(' + '),
          next.last ? `last done ${relDayLc(next.last)}` : 'not done yet',
          durations[next.name] ? `about ${fmt0(mean(durations[next.name]))} min` : null].filter(Boolean).join(', '))),
      recovery != null ? h('a', { class: 'recovery-chip', href: '#/whoop', 'aria-label': `Recovery ${recovery} percent` },
        h('span', { class: 'num', style: { fontSize: '30px', color: recovery >= 67 ? 'var(--deep-green)' : recoveryColor(recovery) } }, `${recovery}%`),
        h('span', { class: 'tiny on-deep-muted' }, 'recovery')) : null),
    recovery != null && recovery < 34 ? h('p', { class: 'small on-deep-muted' }, 'Recovery is low today. A lighter session or a walk may suit you better.') : null,
    fatigue ? h('p', { class: 'small on-deep-muted fatigue-note' }, h('span', { class: 'fn-dot', 'aria-hidden': 'true' }), fatigue) : null,
    expectRow(expected(next.name), ana),
    h('div', { class: 'next-actions' },
      h('a', { class: 'btn kcal', href: `#/train/new?routine=${next.id}` }, `Start ${next.name}`),
      h('button', { class: 'btn outline-light', onclick: () => pickRoutine(routines) }, 'Other routine')))
    : h('section', { class: 'card next-up' },
      h('h2', null, 'Start training'),
      h('p', { class: 'small on-deep-muted' }, 'Save the exercises you repeat as a routine and the next one shows up here.'),
      h('div', { class: 'next-actions' }, h('a', { class: 'btn kcal', href: '#/train/new' }, 'Empty workout'), h('a', { class: 'btn outline-light', href: '#/train/strength' }, 'Routines')));

  // This week, Monday to Sunday.
  const ws = weekStart(today);
  const week = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const kindOf = (d) => { const x = byDay[d] || {}; return x.lifts?.length && x.cardio?.length ? 'both' : x.lifts?.length ? 'lift' : x.cardio?.length ? 'cardio' : 'rest'; };
  const weekLifts = week.reduce((a, d) => a + (byDay[d]?.lifts?.length || 0), 0);
  const weekCardio = week.flatMap(d => byDay[d]?.cardio || []);
  const wkStats = stats.weeks.find(w => w.week === ws) || { volume_kg: 0 };
  const prevStats = stats.weeks.find(w => w.week === addDays(ws, -7));
  const volChange = prevStats?.volume_kg ? (wkStats.volume_kg / prevStats.volume_kg - 1) * 100 : null;
  const goal = settings.lift_days_goal || 0;
  const dayIcon = { lift: 'train', cardio: 'run', both: 'train', rest: null };
  const weekPlanned = occs.filter(o => o.date >= ws && o.date <= addDays(ws, 6));
  const weekCard = h('section', { class: 'card', 'aria-label': 'This week' },
    h('div', { class: 'card-head' }, h('h2', null, 'This week'), h('span', { class: 'small muted' }, weekPlanned.length
      ? `${weekPlanned.filter(o => o.done).length} of ${weekPlanned.length} planned done`
      : `${shortDate(ws).split(', ').slice(1).join(', ')} to ${shortDate(addDays(ws, 6)).split(', ').slice(1).join(', ')}`)),
    h('div', { class: 'week-dots' }, week.map(d => {
      const k = kindOf(d);
      const future = d > today;
      // A planned session that hasn't happened yet shows as a dashed ring in its color.
      const plan = occs.filter(o => o.date === d && !o.done);
      const p = (k === 'rest' || future) && plan.length ? plan[0] : null;
      const planText = plan.length ? `, planned: ${plan.map(o => `${o.title}${o.time ? ` at ${clock(o.time)}` : ''}`).join(', ')}` : '';
      const label = `${new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' })}: ${future ? (plan.length ? '' : 'nothing planned') : { lift: 'lifting', cardio: 'cardio', both: 'lifting and cardio', rest: d === today ? 'nothing yet' : 'rest' }[k]}${planText}`.replace(': , ', ': ');
      return h('span', { class: 'wd' },
        h('span', { class: `wd-dot k-${p ? `plan-${p.kind}` : future ? 'future' : k}${d === today ? ' is-today' : ''}`, role: 'img', 'aria-label': label },
          p ? ({ strength: 'L', cardio: 'C', stretch: 'S' }[p.kind]) : dayIcon[k] && !future ? icon(dayIcon[k], 18) : null),
        h('span', { class: 'tiny muted', 'aria-hidden': 'true' }, new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'narrow' })),
        plan.length && plan[0].time ? h('span', { class: 'tiny muted wd-time', 'aria-hidden': 'true' }, clock(plan[0].time)) : null);
    })),
    h('div', { class: 'grid-3', style: { borderTop: '1px solid var(--rule)', paddingTop: '12px' } },
      h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, goal ? `${weekLifts} of ${goal}` : String(weekLifts)), h('span', { class: 'label' }, goal ? 'Lifting goal' : 'Lifting sessions')),
      h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, fmt0(toDisplayW(wkStats.volume_kg))),
        h('span', { class: 'label' }, `${wUnit()} lifted${volChange != null && Math.abs(volChange) >= 1 ? `, ${volChange > 0 ? 'up' : 'down'} ${fmt0(Math.abs(volChange))}%` : ''}`)),
      h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, weekCardio.some(c => c.distance_m) ? fmtDist(weekCardio.reduce((a, c) => a + (c.distance_m || 0), 0)) : String(weekCardio.length)),
        h('span', { class: 'label' }, weekCardio.some(c => c.distance_m) ? `cardio, ${weekCardio.length} session${weekCardio.length === 1 ? '' : 's'}` : 'cardio sessions'))));

  // Coming up: the planned sessions after the next one.
  const later = upcoming.slice(nextOcc ? 1 : 0, (nextOcc ? 1 : 0) + 4);
  const color = (k) => (k === 'strength' ? 'var(--lift)' : k === 'cardio' ? 'var(--kcal)' : 'var(--green)');
  const comingCard = h('section', { class: 'card', 'aria-label': 'Coming up', style: { gap: 0 } },
    h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Coming up'), h('a', { class: 'small', href: '#/train/schedule' }, sch.schedule.length ? 'Edit schedule' : 'Plan your week')),
    later.length ? h('div', { class: 'list' }, later.map(o => h('button', { class: 'sched-row', onclick: () => editSchedule(sch.schedule.find(s => s.id === o.schedule_id), schCtx, o) },
      h('span', { class: 'sched-bar', style: { background: color(o.kind) }, 'aria-hidden': 'true' }),
      h('span', { class: 'main' }, h('span', { class: 'title' }, occTitle(o)), h('span', { class: 'small muted' }, [o.moved_from ? `Moved from ${shortDate(o.moved_from)}` : KIND_LABEL[o.kind], extras(o)].filter(Boolean).join('. '))),
      h('span', { class: 'small', style: { fontWeight: 600, whiteSpace: 'nowrap' } }, whenText(o)))))
      : h('p', { class: 'note' }, sch.schedule.length ? 'Nothing else planned in the next four weeks.' : 'Schedule your lifting and cardio for each week, with times and reminders, and the next session shows at the top.'));

  // 12-week trend.
  const weeks = stats.weeks.slice(-12);
  const strainByWeek = weeks.map(w => mean(summary.days.filter(d => d.date >= w.week && d.date < addDays(w.week, 7)).map(d => d.whoop?.strain ?? null)));
  const sessionsByWeek = weeks.map(w => Object.entries(byDay).filter(([d]) => d >= w.week && d < addDays(w.week, 7)).reduce((a, [, x]) => a + (x.lifts?.length || 0) + (x.cardio?.length || 0), 0));
  const series = {
    volume: { values: weeks.map(w => toDisplayW(w.volume_kg)), fmt: fmt0, label: `${wUnit()} lifted per week`, avg: (v) => `Average ${fmt0(mean(v))} ${wUnit()} a week` },
    sessions: { values: sessionsByWeek, fmt: fmt0, label: 'Sessions per week (lifting and cardio)', avg: (v) => `Average ${fmt1(mean(v))} sessions a week` },
    distance: { values: weeks.map(w => toDist(w.distance_m)), fmt: (v) => fmt1(v), label: `${distUnit()} per week`, avg: (v) => `Average ${fmt1(mean(v))} ${distUnit()} a week` },
    strain: { values: strainByWeek, fmt: fmt1, label: 'Average WHOOP day strain', avg: (v) => (mean(v) == null ? 'Connect WHOOP to see strain' : `Average day strain ${fmt1(mean(v))}`) },
    output: { values: weeks.map(w => mean((ana?.output || []).filter(d => d.date >= w.week && d.date < addDays(w.week, 7) && d.date <= today).map(d => d.output))), fmt: fmt1, label: 'Average day Output', avg: (v) => `Average day Output ${fmt1(mean(v) ?? 0)}` },
    load: { values: weeks.map(w => ana?.load?.weeks?.find(x => x.week === w.week)?.load ?? 0), fmt: fmt0, label: 'Weekly session load', avg: (v) => `Average load ${fmt0(mean(v) ?? 0)} a week` },
  }[measure];
  const trendCard = h('section', { class: 'card', 'aria-label': 'Last 12 weeks' },
    h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, '12 weeks'),
      h('div', { class: 'segmented', role: 'tablist', 'aria-label': 'Measure' },
        [['volume', 'Volume'], ['output', 'Output'], ['load', 'Load'], ['sessions', 'Sessions'], ...(whoopOn() ? [['strain', 'Strain']] : [])].map(([k, l]) =>
          h('button', { role: 'tab', 'aria-selected': String(measure === k), onclick: () => { measure = k; refresh(); } }, l)))),
    !series.values.some(v => v) ? h('p', { class: 'note' }, measure === 'strain' ? 'Connect WHOOP to see weekly strain.' : 'Log workouts and cardio and your weekly trend shows up here.') : chart({ n: weeks.length, w: 640, h: 170, yMin: 0, bars: [{ values: series.values, colorFn: (v, i) => (i === weeks.length - 1 ? 'var(--kcal)' : 'var(--lift)') }],
      xLabels: dateTicks(weeks.map(w => w.week), 3), yFormat: series.fmt, label: `${series.label} for 12 weeks: ${series.values.map(v => (v == null ? 'none' : series.fmt(v))).join(', ')}` }),
    h('span', { class: 'small muted' }, `${series.avg(series.values.slice(0, -1))}. This week so far in orange.`));

  // Month calendar with strength and cardio dots.
  const inMonth = Object.entries(byDay).filter(([d]) => d.startsWith(month.slice(0, 7)));
  const liftDays = inMonth.filter(([, x]) => x.lifts?.length).length, cardioDays = inMonth.filter(([, x]) => x.cardio?.length).length;
  const cells = monthCells(month).map(iso => {
    if (!iso) return h('span', { 'aria-hidden': 'true' });
    const n = Number(iso.slice(8));
    const plan = occs.filter(o => o.date === iso && !o.done);
    if (iso > today) return plan.length
      ? h('button', { class: 'cal-day v-future has-plan', 'aria-label': `${shortDate(iso)}, planned: ${plan.map(o => o.title).join(', ')}`, onclick: () => planSheet(iso, plan, sch, schCtx) },
          h('b', null, n), h('span', { class: 'cal-dots', 'aria-hidden': 'true' }, plan.slice(0, 3).map(o => h('i', { class: `p-${o.kind}` }))))
      : h('span', { class: 'cal-day v-future', 'aria-hidden': 'true' }, h('b', null, n));
    const x = byDay[iso] || {};
    const k = kindOf(iso);
    return h('button', { class: `cal-day t-${k}`, 'aria-current': iso === today ? 'date' : null,
      'aria-label': `${shortDate(iso)}, ${{ lift: 'lifting', cardio: 'cardio', both: 'lifting and cardio', rest: 'rest' }[k]}`, onclick: () => daySheet(iso, x) },
      h('b', null, n), h('span', { class: 'cal-dots', 'aria-hidden': 'true' }, x.lifts?.length ? h('i', { class: 'd-lift' }) : null, x.cardio?.length ? h('i', { class: 'd-cardio' }) : null));
  });
  const firstData = Object.keys(byDay)[0] || today;
  const calendar = h('section', { class: 'card', 'aria-label': `Calendar, ${monthName(month)}` },
    h('div', { class: 'cal-head' },
      h('button', { class: 'icon-btn bordered', 'aria-label': 'Previous month', disabled: month <= monthStart(firstData), onclick: () => { month = addMonths(month, -1); refresh(); } }, icon('left')),
      h('span', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center' } }, h('h2', null, monthName(month)),
        h('span', { class: 'tiny muted' }, `${liftDays} lifting, ${cardioDays} cardio day${cardioDays === 1 ? '' : 's'}`)),
      h('button', { class: 'icon-btn bordered', 'aria-label': 'Next month', disabled: month >= monthStart(today), onclick: () => { month = addMonths(month, 1); refresh(); } }, icon('right'))),
    h('div', { class: 'cal-grid' }, ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => h('span', { class: 'cal-dow', 'aria-hidden': 'true' }, x)), cells),
    h('div', { class: 'legend' },
      h('span', null, h('i', { class: 'd-lift', style: { width: '8px', height: '8px', borderRadius: '4px' } }), 'Strength'),
      h('span', null, h('i', { class: 'd-cardio', style: { width: '8px', height: '8px', borderRadius: '4px' } }), 'Cardio'),
      sch.schedule.length ? h('span', null, h('i', { class: 'p-strength', style: { width: '8px', height: '8px', borderRadius: '4px' } }), 'Planned') : null,
      h('span', null, 'Tap a day to see it')));

  // Recent sessions.
  const recentList = Object.entries(byDay).reverse().flatMap(([d, x]) => [
    ...(x.lifts || []).map(l => ({ d, kind: 'lift', title: l.name, sub: l.duration_min ? `${l.duration_min} min` : 'Strength', href: `#/train/${l.id}` })),
    ...(x.cardio || []).map(c => ({ d, kind: 'cardio', title: c.distance_m ? `${c.activity}, ${fmtDist(c.distance_m)}` : c.activity,
      sub: [c.duration_s ? fmtDur(c.duration_s) : null, fmtPace(c.activity, c.distance_m, c.duration_s), c.strain != null ? `strain ${fmt1(c.strain)}` : null].filter(Boolean).join(', '),
      href: c.id ? `#/train/cardio/${c.id}` : `#/train/cardio/whoop/${encodeURIComponent(c.whoop_id)}` })),
  ]).slice(0, 6);
  const recent = h('section', { class: 'card', 'aria-label': 'Recent sessions', style: { gap: 0 } },
    h('h2', { style: { marginBottom: '4px' } }, 'Recent sessions'),
    recentList.length ? h('div', { class: 'list' }, recentList.map(s => h('a', { class: 'list-row linkish', href: s.href },
      h('span', { class: `act-ic sm k-${s.kind}`, 'aria-hidden': 'true' }, icon(s.kind === 'lift' ? 'train' : 'run')),
      h('div', { class: 'main' }, h('span', { class: 'title' }, s.title), h('span', { class: 'small muted' }, s.sub)),
      h('span', { class: 'small muted' }, relDay(s.d)))))
      : h('p', { class: 'note' }, 'Your workouts and cardio show up here.'));

  // Records set this calendar month.
  const mStart = monthStart(today);
  const recs = [
    ...stats.exercises.filter(e => e.best_e1rm_date >= mStart).map(e => ({ d: e.best_e1rm_date, n: `${e.name}, estimated 1-rep max`, v: `${liftDisplay(e.best_e1rm_kg)} ${wUnit()}` })),
    ...stats.exercises.filter(e => e.heaviest_date >= mStart && e.heaviest_date !== e.best_e1rm_date).map(e => ({ d: e.heaviest_date, n: `${e.name}, heaviest set`, v: `${liftDisplay(e.heaviest_kg)} × ${e.heaviest_reps}` })),
    ...stats.exercises.filter(e => e.best_hold_date >= mStart).map(e => ({ d: e.best_hold_date, n: `${e.name}, longest hold`, v: fmtHold(e.best_hold_s) })),
    ...stats.exercises.filter(e => e.heaviest_hold_date >= mStart && e.heaviest_hold_date !== e.best_hold_date).map(e => ({ d: e.heaviest_hold_date, n: `${e.name}, heaviest hold`, v: `+${liftDisplay(e.heaviest_hold_kg)} ${wUnit()}, ${fmtHold(e.heaviest_hold_s)}` })),
    ...stats.cardio_records.flatMap(r => [
      r.longest_distance?.date >= mStart ? { d: r.longest_distance.date, n: `${r.activity}, longest`, v: fmtDist(r.longest_distance.distance_m) } : null,
      r.best_pace?.date >= mStart ? { d: r.best_pace.date, n: `${r.activity}, best pace`, v: fmtPace(r.activity, r.best_pace.distance_m, r.best_pace.duration_s) } : null]).filter(Boolean),
  ].sort((a, b) => (a.d < b.d ? 1 : -1)).slice(0, 5);
  const records = recs.length ? h('section', { class: 'card', 'aria-label': 'New records this month', style: { gap: '8px' } },
    h('div', { class: 'card-head' }, h('h2', null, 'Records this month'), h('a', { class: 'small', href: '#/train/records' }, 'All records')),
    ...recs.map(r => h('div', { class: 'kv' }, h('span', null, r.n), h('span', { style: { fontWeight: 600, whiteSpace: 'nowrap' } }, `${r.v}, ${shortDate(r.d).split(', ').slice(1).join(', ')}`)))) : null;

  root.replaceChildren(
    pageHead('Strength and cardio', 'Train', [h('a', { class: 'btn sm', href: '#/train/calendar' }, 'Calendar'), h('a', { class: 'btn sm', href: '#/train/cardio/new' }, 'Log cardio'), h('a', { class: 'btn sm primary desk-only', href: '#/train/new' }, 'Empty workout')]),
    h('div', { class: 'stack' },
      trainSwitch('overview'),
      h('div', { class: 'row' },
        h('div', { class: 'grow-3 stack' }, nextCard, analyticsCard(ana), fatigueCard(day), strengthCard(day), activeCard(day), weekCard, comingCard, trendCard),
        h('div', { class: 'grow-2 stack' }, calendar, recent, records))));
}

function fatigueNote(day) {
  const r = day?.rhr, st = day?.stalled?.[0];
  if (!r?.elevated && !st) return null;
  const up = r?.elevated && r.now != null ? Math.round(r.now - r.normal.median) : null;
  if (up && st) return `Resting HR is ${up} above your normal and ${st.name.toLowerCase()} has stalled. Fine to train; keep an eye on it.`;
  if (up) return `Resting HR is ${up} above your normal. Fine to train; ease off if warm-ups feel heavy.`;
  return null;
}

/** Resting heart rate over 30 days against your normal band, plus stalled lifts. */
function fatigueCard(day) {
  const r = day?.rhr;
  const vals = r?.days?.map(x => x.rhr) || [];
  if (vals.filter(v => v != null).length < 7) return null;
  const st = day.stalled || [];
  const watch = r.elevated || st.length > 0;
  const lo = Math.min(...vals.filter(v => v != null), r.normal?.low ?? 99) - 3, hi = Math.max(...vals.filter(v => v != null), r.normal?.high ?? 0) + 3;
  const W = 358, H = 120, Y = (v) => 8 + ((hi - v) / (hi - lo)) * 96, X = (i) => 32 + i * ((W - 40) / (vals.length - 1));
  const svg = h('svg', { class: 'chart', style: 'max-width: 560px', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Resting heart rate over 30 days${r.normal ? `, your normal ${r.normal.low} to ${r.normal.high}` : ''}, now ${fmt0(r.now)}` });
  if (r.normal) {
    svg.append(h('rect', { x: 32, y: Y(r.normal.high), width: W - 40, height: Y(r.normal.low) - Y(r.normal.high), fill: 'var(--tint-primary)', rx: 4 }));
    svg.append(h('text', { x: W - 10, y: Y(r.normal.low) + 13, 'text-anchor': 'end' }, 'your normal'));
  }
  for (const t of [Math.ceil(lo / 5) * 5, Math.floor(hi / 5) * 5]) svg.append(h('text', { x: 0, y: Y(t) + 4 }, String(t)));
  const pts = vals.map((v, i) => (v == null ? null : `${X(i)},${Y(v)}`)).filter(Boolean);
  svg.append(h('polyline', { points: pts.join(' '), fill: 'none', stroke: 'var(--primary)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  const lastI = vals.map((v, i) => (v == null ? -1 : i)).filter(i => i >= 0).pop();
  svg.append(h('circle', { cx: X(lastI), cy: Y(vals[lastI]), r: 4.5, fill: r.elevated ? 'var(--kcal)' : 'var(--primary)' }));
  return h('section', { class: 'card', 'aria-label': 'Fatigue check' },
    h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Fatigue check'), h('span', { class: 'badge' + (watch ? ' warn' : ' ok') }, watch ? 'Watch' : 'Normal')),
    h('span', { class: 'small muted' }, 'Daytime resting heart rate, 30 days'),
    svg,
    h('div', { class: 'grid-2' },
      h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '22px' } }, r.now != null ? `${fmt0(r.now)} bpm` : '-'), h('span', { class: 'label' }, r.normal ? `Today, normal ${r.normal.low} to ${r.normal.high}` : 'Today')),
      st.length ? h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '22px' } }, `${st[0].sessions} sessions`), h('span', { class: 'label' }, `${st[0].name} e1RM flat at ${liftDisplay(st[0].e1rm_kg)} ${wUnit()}`)) : null),
    watch ? h('p', { class: 'note small' }, r.elevated && st.length ? 'If both stay put for a few more days, a lighter week usually helps. Nothing to change today.' : r.elevated ? 'One high stretch is common after travel, drinks or a hard week. Check again in a few days.' : 'A lift can stall for a few sessions. Hold the weight, or try the next steps on Strength.') : null,
    watch ? h('a', { class: 'btn sm', href: '#/train/schedule', style: { alignSelf: 'flex-start' } }, 'Plan a lighter week') : null);
}

/** Estimated max for your top lifts divided by trend weight, with a 6-week sparkline. */
function strengthCard(day) {
  const rel = day?.relative;
  const lifts = (rel?.lifts || []).filter(l => l.ratio != null);
  if (!lifts.length || !rel.trend_kg) return null;
  const held = lifts.every(l => (l.change_pct ?? 0) >= -1);
  const spark = (vals) => {
    const v = vals.filter(x => x != null);
    if (v.length < 2) return null;
    const mn = Math.min(...v), mx = Math.max(...v);
    const pts = vals.map((x, i) => (x == null ? null : `${(4 + i * (88 / (vals.length - 1))).toFixed(1)},${(24 - ((x - mn) / (mx - mn || 1)) * 20).toFixed(1)}`)).filter(Boolean);
    return h('svg', { viewBox: '0 0 96 28', width: 96, height: 28, 'aria-hidden': 'true' }, h('polyline', { points: pts.join(' '), fill: 'none', stroke: 'var(--primary)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  };
  return h('section', { class: 'card', 'aria-label': 'Strength for your bodyweight', style: { gap: '4px' } },
    h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Strength for your weight'), h('span', { class: 'badge' + (held ? ' ok' : ' warn') }, held ? 'Held' : 'Slipping')),
    h('span', { class: 'small muted' }, `Estimated one-rep max ÷ trend weight (${fmt1(toDisplayW(rel.trend_kg))} ${wUnit()}${rel.change_kg != null && Math.abs(rel.change_kg) >= 0.3 ? `, ${rel.change_kg < 0 ? 'down' : 'up'} ${fmt1(Math.abs(toDisplayW(rel.change_kg)))} in 6 weeks` : ''})`),
    h('div', { class: 'list' }, lifts.map(l => h('div', { class: 'list-row' },
      h('div', { class: 'main' }, h('span', { class: 'title' }, l.name), h('span', { class: 'small muted' }, `${liftDisplay(l.e1rm_kg)} ${wUnit()} e1RM`)),
      spark(l.series),
      h('div', { class: 'stat', style: { alignItems: 'flex-end', minWidth: '56px' } }, h('span', { class: 'num', style: { fontSize: '20px' } }, `${l.ratio.toFixed(2)}×`),
        h('span', { class: 'label' }, l.change_pct == null ? '' : `${l.change_pct >= 0 ? '+' : '−'}${fmt0(Math.abs(l.change_pct))}%`))))));
}

/** Exercise minutes this week (WHOOP workouts, or Apple Watch when Apple Health is on), moderate and vigorous, against the 150-minute guideline. */
function activeCard(day) {
  const wk = day?.active?.week;
  if (!wk || !wk.some(d => d.minutes != null)) return null;
  const total = wk.reduce((a, d) => a + (d.minutes || 0), 0), vig = wk.reduce((a, d) => a + (d.vigorous || 0), 0);
  const max = Math.max(60, ...wk.map(d => d.minutes || 0));
  const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  return h('section', { class: 'card', 'aria-label': 'Active minutes this week' },
    h('div', { class: 'card-head' }, h('h2', null, 'Active minutes'), h('span', null, h('span', { class: 'num', style: { fontSize: '26px' } }, fmt0(total)), h('span', { class: 'small muted' }, ' of 150'))),
    h('div', { class: 'mini-bars', role: 'img', 'aria-label': `This week by day: ${wk.filter(d => d.minutes != null).map((d, i) => `${names[i]} ${d.minutes}`).join(', ')} minutes. ${vig} minutes vigorous.` },
      wk.map((d, i) => h('span', { class: 'mb' },
        h('span', { class: 'mb-stack' },
          h('span', { style: { height: `${((d.vigorous || 0) / max) * 80}px`, background: 'var(--kcal)' } }),
          h('span', { style: { height: `${(Math.max(0, (d.minutes || 0) - (d.vigorous || 0)) / max) * 80}px`, background: 'var(--primary)' } })),
        h('span', { class: 'tiny muted' }, 'MTWTFSS'[i])))),
    h('div', { class: 'legend' },
      h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: 'var(--primary)' } }), 'Moderate'),
      h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: 'var(--kcal)' } }), 'Vigorous'),
      h('span', null, appleOn() ? 'From Apple Watch exercise minutes' : 'From your WHOOP workouts')));
}

function pickRoutine(routines) {
  const s = openSheet({
    title: 'Start a routine',
    body: h('div', { class: 'list' },
      routines.map(r => h('a', { class: 'list-row linkish', href: `#/train/new?routine=${r.id}`, onclick: () => s.close() },
        h('div', { class: 'main' }, h('span', { class: 'title' }, r.name), h('span', { class: 'small muted' }, r.last ? `Last done ${relDayLc(r.last)}` : 'Not done yet')),
        icon('right', 18))),
      h('a', { class: 'btn block', href: '#/train/new', style: { marginTop: '12px' }, onclick: () => s.close() }, 'Empty workout')),
  });
}

function planSheet(iso, plan, sch, ctx) {
  const s = openSheet({
    title: `${shortDate(iso)}, planned`,
    body: h('div', { class: 'list' }, plan.map(o => h('button', { class: 'list-row', onclick: () => { s.close(); editSchedule(sch.schedule.find(x => x.id === o.schedule_id), ctx, o); } },
      h('div', { class: 'main' }, h('span', { class: 'title' }, occTitle(o)), h('span', { class: 'small muted' }, [KIND_LABEL[o.kind], o.time ? clock(o.time) : null].filter(Boolean).join(', '))),
      icon('right', 18)))),
  });
}

function daySheet(iso, x) {
  const s = openSheet({
    title: shortDate(iso),
    body: h('div', { class: 'stack' },
      (x.lifts?.length || x.cardio?.length) ? h('div', { class: 'list' },
        ...(x.lifts || []).map(l => h('a', { class: 'list-row linkish', href: `#/train/${l.id}`, onclick: () => s.close() },
          h('div', { class: 'main' }, h('span', { class: 'title' }, l.name), h('span', { class: 'small muted' }, l.duration_min ? `Strength, ${l.duration_min} min` : 'Strength')), icon('right', 18))),
        ...(x.cardio || []).map(c => h('a', { class: 'list-row linkish', href: c.id ? `#/train/cardio/${c.id}` : `#/train/cardio/whoop/${encodeURIComponent(c.whoop_id)}`, onclick: () => s.close() },
          h('div', { class: 'main' }, h('span', { class: 'title' }, c.distance_m ? `${c.activity}, ${fmtDist(c.distance_m)}` : c.activity),
            h('span', { class: 'small muted' }, [c.duration_s ? fmtDur(c.duration_s) : null, c.strain != null ? `strain ${fmt1(c.strain)}` : null].filter(Boolean).join(', ') || 'Cardio')), icon('right', 18))))
        : h('p', { class: 'note' }, 'Rest day. Nothing logged.'),
      iso === todayISO() ? h('a', { class: 'btn primary block', href: '#/train/new', onclick: () => s.close() }, 'Start a workout') : null),
  });
}

function expectRow(v, ana) {
  if (v == null) return null;
  const wk = (ana?.output || []).slice(-7).filter(d => d.output > 0);
  return h('a', { class: 'expect-row', href: '#/train/output' },
    h('span', { class: 'stat' }, h('span', { class: 'tiny on-deep-muted' }, 'Expected Output'), h('span', { style: { fontWeight: 600 } }, `About ${Math.round(v)}, ${v < 10 ? 'Light' : v < 14 ? 'Moderate' : v < 18 ? 'Hard' : 'All out'}`)),
    wk.length ? h('span', { class: 'stat', style: { alignItems: 'flex-end' } }, h('span', { class: 'tiny on-deep-muted' }, 'Last 7 days'), h('span', { style: { fontWeight: 600 } }, `Avg ${fmt1(wk.reduce((a, d) => a + d.output, 0) / wk.length)}`)) : null);
}

/** Links into Output and the training analytics, each with its headline number. */
function analyticsCard(a) {
  if (!a) return null;
  const today = a.output[a.output.length - 1];
  const under = a.muscles.list.filter(m => m.sets < 10 && ['Back', 'Chest', 'Quads', 'Glutes', 'Shoulders', 'Hamstrings'].includes(m.muscle)).length;
  const E = a.endurance, tot = E.easy + E.moderate + E.hard;
  const L = a.load;
  const chg = L.prev_week_load ? Math.round((L.week_load / L.prev_week_load - 1) * 100) : null;
  const row = (href, title, sub, val) => h('a', { class: 'list-row linkish', href },
    h('div', { class: 'main' }, h('span', { class: 'title' }, title), h('span', { class: 'small muted' }, sub)),
    val ? h('span', { class: 'num', style: { fontSize: '18px' } }, val) : null, icon('right', 18));
  return h('section', { class: 'card ana-links', 'aria-label': 'Training analytics', style: { gap: 0 } },
    h('h2', { style: { marginBottom: '4px' } }, 'Analytics'),
    h('div', { class: 'list' },
      row('#/train/output', 'Output', `Today ${fmt1(today?.output || 0)}, ${today?.band || 'Light'}`, null),
      row('#/train/load', 'Training load', `Last week ${fmt0(L.week_load)}${chg != null ? `, ${chg >= 0 ? '+' : '−'}${Math.abs(chg)}%` : ''}${L.weeks.some(w => w.jump) ? ', a jump flagged' : ''}`, null),
      row('#/train/muscles', 'Muscles', under ? `${under} under 10 sets last week` : 'All main muscles 10+ sets', null),
      row('#/train/next', 'Next steps', `${a.next.ready.length} ready to move up, ${a.next.stalled.length} stalled`, null),
      tot ? row('#/train/endurance', 'Endurance', `${Math.round((E.easy / tot) * 100)}% easy, last 4 weeks`, null) : null,
      row('#/train/benchmark', 'Benchmark day', 'Grip, push-ups, plank, 5 km, box jump', null),
      row('#/train/blocks', 'Training blocks', 'Planned progression with a deload week', null),
      row('#/train/records', 'Records', 'Every kind, from lifts to rounds', null)));
}
