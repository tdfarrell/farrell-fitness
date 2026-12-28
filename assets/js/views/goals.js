// Goals and challenges (one screen, two tabs), passes, comeback weeks and milestones.
// Goals: one measurement with an end date. Challenges: ongoing weekly targets with their own streaks.
import { h, icon, fmt0, fmt1, todayISO, shortDate, toast, confirmSheet } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, markStale, wUnit, toDisplayW, fromDisplayW, imperial, liftDisplay } from '../store.js';
import { pageHead, loading } from '../components.js';
import { chart } from '../charts.js';
import { addDays } from '../tdee.js';
import { weekStart } from '../stats.js';
import { fmtHold, parseHold } from '../hold.js';

const md = (iso) => shortDate(iso).split(', ').slice(1).join(', ');
const IN = 2.54;

export async function render(root, params) {
  const [a, b, c] = params;
  if (a === 'milestones') return renderMilestones(root, b ? decodeURIComponent(b) : null);
  if (a === 'new') return renderNew(root, b === 'challenge' ? 'challenge' : 'goal', null);
  if (a === 'edit' && b) return renderNew(root, null, +b);
  if (a === 'goal' && b) return renderGoal(root, +b);
  if (a === 'passes') return renderPasses(root);
  if (a === 'manage') return renderManage(root);
  return renderHub(root, a === 'challenges' ? 'challenges' : 'goals');
}

/* ---------- values in your units ---------- */

const MEAS = [['waist', 'Waist'], ['hips', 'Hips'], ['chest', 'Chest'], ['neck', 'Neck'], ['shoulders', 'Shoulders'], ['arm_l', 'Left arm'], ['arm_r', 'Right arm'],
  ['thigh_l', 'Left thigh'], ['thigh_r', 'Right thigh'], ['body_fat', 'Body fat'], ['vo2max', 'VO2 max']];
const DISTS = [[1609.34, '1 mile'], [5000, '5 km'], [10000, '10 km'], [3218.69, '2 miles'], [21097.5, 'Half marathon']];

/** Converts a goal's stored value (kg, cm, seconds) to what you see. */
export function shown(g, v) {
  if (v == null) return null;
  if (g.metric === 'weight' || g.metric === 'lift') return toDisplayW(v);
  if (g.metric === 'measurement' && g.ref !== 'body_fat' && g.ref !== 'vo2max') return imperial() ? v / IN : v;
  return v;
}
function stored(metric, ref, v) {
  if (v == null || v === '') return null;
  if (metric === 'weight' || metric === 'lift') return fromDisplayW(v);
  if (metric === 'measurement' && ref !== 'body_fat' && ref !== 'vo2max') return imperial() ? Number(v) * IN : Number(v);
  if (metric === 'cardio_time') return parseHold(String(v));
  return Number(v);
}
export function goalText(g, v) {
  if (v == null) return '-';
  const x = shown(g, v);
  switch (g.metric) {
    case 'weight': return `${fmt1(x)} ${wUnit()}`;
    case 'lift': return `${liftDisplay(v)} ${wUnit()}`;
    case 'measurement': return g.ref === 'body_fat' ? `${fmt1(x)}%` : g.ref === 'vo2max' ? fmt1(x) : `${fmt1(x)} ${imperial() ? 'in' : 'cm'}`;
    case 'cardio_time': return fmtHold(Math.round(v));
    case 'circuit': return `${fmt0(v)} reps`;
    case 'habit_count': return `${fmt0(v)} days`;
    case 'fast_count': return `${fmt0(v)} fast${Math.round(v) === 1 ? '' : 's'}`;
    case 'fast_hours': case 'fast_longest': return `${fmt1(v).replace('.0', '')} h`;
    default: return String(Math.round(v * 100) / 100);
  }
}
const STATE = { ahead: ['Ahead', 'ok'], on_pace: ['On pace', 'ok'], behind: ['Behind', 'warn'], waiting: ['No data yet', ''], hit: ['Hit', 'ok'], missed: ['Missed', ''], ended: ['Ended', ''] };
const goalIcon = { weight: 'weight', measurement: 'ruler', lift: 'train', circuit: 'timer', cardio_time: 'run', habit_count: 'habits', lab: 'health', fast_count: 'timer', fast_hours: 'timer', fast_longest: 'timer' };
const chIcon = { workouts: 'train', cardio: 'run', steps_avg: 'flame', protein_days: 'food', fiber_days: 'food', calorie_days: 'food', sleep_nights: 'timer', habit_days: 'habits', logged_days: 'journal', fast_days: 'timer' };

function tabs(cur) {
  return h('nav', { class: 'segmented big', 'aria-label': 'Goals or challenges' },
    h('a', { href: '#/goals', 'aria-current': cur === 'goals' ? 'page' : null }, 'Goals'),
    h('a', { href: '#/goals/challenges', 'aria-current': cur === 'challenges' ? 'page' : null }, 'Challenges'));
}

function bar(pct, cls = '') { return h('span', { class: 'meter goal-meter ' + cls, role: 'img', 'aria-label': `${Math.round(pct)} percent` }, h('span', { style: { width: `${Math.max(0, Math.min(100, pct))}%` } })); }

/* ---------- hub ---------- */

async function renderHub(root, tab) {
  root.replaceChildren(loading());
  await loadSummary();
  const g = await get('game');
  const desktop = matchMedia('(min-width: 1024px)').matches;
  const goalsCard = goalsList(g.goals);
  const chal = challengesPanel(g);
  root.replaceChildren(
    pageHead('Progress', 'Goals and challenges', [h('a', { class: 'btn sm', href: '#/goals/new/goal' }, icon('plus', 16), 'New goal'), h('a', { class: 'btn sm', href: '#/goals/new/challenge' }, icon('plus', 16), 'New challenge')]),
    ...(!g.on ? [h('p', { class: 'banner info' }, 'Game features are off. Turn them on in Settings to see streaks and passes.')] : []),
    desktop ? h('div', { class: 'stack' }, h('div', { class: 'row' }, h('div', { class: 'grow-3 stack' }, chal.list), h('div', { class: 'grow-2 stack' }, chal.streak)), goalsCard, milestoneStrip())
      : h('div', { class: 'stack' }, tabs(tab), ...(tab === 'goals' ? [h('p', { class: 'small muted', style: { margin: '0 4px' } }, 'Goals are one measurement with an end date. Ongoing targets live under Challenges.'), goalsCard]
        : [chal.week, chal.list, chal.streak])));
  if (desktop) loadMilestoneStrip(root);
}

function goalsList(goals) {
  const active = goals.filter(x => x.status === 'active');
  const done = goals.filter(x => x.status !== 'active');
  return h('section', { class: 'card', 'aria-label': 'Goals' },
    h('div', { class: 'card-head' }, h('h2', null, 'Goals'), h('span', { class: 'small muted' }, active.length ? `${active.length} active` : '')),
    active.length ? h('div', { class: 'list' }, active.map(x => {
      const [lbl, cls] = STATE[x.state] || ['', ''];
      const pace = x.state === 'behind' && x.gap != null ? `Behind by ${goalText(x, Math.abs(x.gap) + (x.metric === 'lift' || x.metric === 'weight' ? 0 : 0)).replace(/^-/, '')}` : lbl;
      return h('a', { class: 'list-row goal-row', href: `#/goals/goal/${x.id}` },
        h('span', { class: 'goal-ic', 'aria-hidden': 'true' }, icon(goalIcon[x.metric] || 'target', 18)),
        h('div', { class: 'main' }, h('span', { class: 'title' }, `${x.name}`),
          h('span', { class: 'small muted' }, `${goalText(x, x.current)} now · ${x.metric === 'fast_count' || x.metric === 'fast_hours' ? `of ${goalText(x, x.target)}` : `from ${goalText(x, x.start)}`} · by ${md(x.end_date)}`),
          x.reward ? h('span', { class: 'small' }, 'Reward: ', h('b', null, x.reward)) : null, bar(x.pct)),
        h('span', { class: 'tag ' + cls }, x.state === 'behind' ? 'Behind' : pace));
    })) : h('p', { class: 'note' }, 'No goals yet. A goal is one number with a date: your weight, waist, a lift, a run time.'),
    h('a', { class: 'btn', href: '#/goals/new/goal', style: { alignSelf: 'flex-start' } }, icon('plus', 16), 'Add a goal'),
    done.length ? h('div', { class: 'list', style: { marginTop: '8px' } }, h('span', { class: 'list-label' }, 'Finished'), done.slice(0, 6).map(x => h('a', { class: 'list-row', href: `#/goals/goal/${x.id}` },
      h('div', { class: 'main' }, h('span', { class: 'title' }, x.name), h('span', { class: 'small muted' }, x.state === 'hit' ? `Reached ${md(x.finished_on)}` : `Best ${goalText(x, x.current)}`)),
      h('span', { class: 'tag ' + (x.status === 'hit' ? 'ok' : '') }, x.status === 'hit' ? 'Hit' : x.status === 'missed' ? 'Missed' : 'Ended')))) : null);
}

export function challengeLine(it) {
  if (it.metric === 'steps_avg') return `${fmt0(it.value)} avg`;
  return `${fmt0(it.value)} of ${fmt0(it.needed)}${it.unit === 'days' ? ' days' : it.unit === 'nights' ? ' nights' : ''}`;
}
function itemState(it, wk) {
  if (it.met) return ['Met', 'ok'];
  if (!it.possible) return ['Missed', ''];
  if (it.metric === 'steps_avg' && it.per_day_needed && it.per_day_needed > it.needed * 1.05) return ['At risk', 'warn'];
  if (it.days_left != null && it.needed - it.value > it.days_left - 1 && it.unit !== 'steps') return ['At risk', 'warn'];
  return ['On track', 'primary'];
}
function itemSub(it) {
  if (it.met) return 'Done for this week';
  if (it.metric === 'steps_avg') return it.per_day_needed ? `About ${fmt0(it.per_day_needed)} a day through Sunday` : 'Week over';
  const left = Math.max(0, it.needed - it.value);
  return it.days_left ? `${fmt0(left)} more, ${it.days_left} day${it.days_left === 1 ? '' : 's'} left` : `${fmt0(left)} short`;
}

function challengesPanel(g) {
  const st = g.state, wk = st.week;
  const ring = (met, total) => h('span', { class: 'ring-wrap', role: 'img', 'aria-label': `${met} of ${total} challenges met` },
    (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 64 64'); s.setAttribute('width', '72'); s.setAttribute('height', '72');
      const c = 2 * Math.PI * 27, d = total ? (met / total) * c : 0;
      s.innerHTML = `<circle cx="32" cy="32" r="27" fill="none" stroke="var(--rule)" stroke-width="7"/><circle cx="32" cy="32" r="27" fill="none" stroke="var(--green)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${d} ${c}" transform="rotate(-90 32 32)"/>`;
      return s; })(), h('b', null, `${met}/${total}`));
  const week = wk ? h('section', { class: 'card', 'aria-label': 'This week' },
    st.comeback ? h('p', { class: 'banner info', style: { margin: 0 } }, h('b', null, `Comeback week. `), `Your ${st.streak}-week streak is paused, not gone. Make this week count and it carries on.`) : null,
    h('div', { style: { display: 'flex', gap: '14px', alignItems: 'center' } }, ring(wk.met, wk.total),
      h('div', { class: 'stack', style: { gap: '4px' } }, h('b', null, `This week counts at ${wk.needed} of ${wk.total}`),
        h('span', { class: 'small muted' }, st.paused ? 'Paused: sick or travelling. Nothing counts or breaks.' : wk.met >= wk.needed ? 'This week already counts.' : wk.possible ? 'Planned rest days and deload weeks never count against you.' : "This week can't count now. A pass or a comeback keeps the streak.")))) : null;
  const items = wk ? wk.items : [];
  const list = h('section', { class: 'card', 'aria-label': 'Challenges' },
    h('div', { class: 'card-head' }, h('h2', null, 'Challenges'), h('a', { class: 'btn sm ghost', href: '#/goals/manage' }, 'Edit')),
    h('span', { class: 'small muted' }, 'Ongoing. Each has its own streak.'),
    items.length ? h('div', { class: 'list' }, items.map(it => {
      const [lbl, cls] = itemState(it, wk);
      const pct = it.needed ? (it.value / it.needed) * 100 : 0;
      return h('a', { class: 'list-row goal-row', href: `#/goals/edit/${it.id}` },
        h('span', { class: 'goal-ic', 'aria-hidden': 'true' }, icon(chIcon[it.metric] || 'target', 18)),
        h('div', { class: 'main' }, h('span', { class: 'title' }, it.name), h('span', { class: 'small muted' }, itemSub(it)), bar(pct, it.met ? 'met' : cls === 'warn' ? 'risk' : ''),
          h('span', { class: 'tiny muted streak-line' }, icon('flame', 13), `${(st.challenge_streaks[it.id] || 0) + (it.met ? 1 : 0)} week${(st.challenge_streaks[it.id] || 0) + (it.met ? 1 : 0) === 1 ? '' : 's'} in a row`, it.counts ? '' : ' · doesn’t count toward the week')),
        h('span', { class: 'goal-side' }, h('b', null, challengeLine(it)), h('span', { class: 'tag ' + cls }, lbl)));
    })) : h('p', { class: 'note' }, 'No challenges yet. A challenge is something you keep doing each week: lift 4 times, hit protein on 5 days, average 9,000 steps.'),
    h('a', { class: 'btn', href: '#/goals/new/challenge', style: { alignSelf: 'flex-start' } }, icon('plus', 16), 'Add a challenge'));
  const streak = h('section', { class: 'card', 'aria-label': 'Week streak' },
    h('div', { class: 'card-head' }, h('h2', null, `${st.streak} week${st.streak === 1 ? '' : 's'} in a row`), h('span', { class: 'tag primary' }, `${st.passes} pass${st.passes === 1 ? '' : 'es'} saved`)),
    h('span', { class: 'small muted' }, 'Weeks where your challenges counted'),
    weekStrip(st.history),
    h('div', { class: 'legend' }, [['Counted', 'var(--green)'], ['Pass', '#F2B98F'], ['Comeback', '#9CC3E6'], ['Missed', 'var(--field)']].map(([l, c]) => h('span', null, h('i', { style: { background: c } }), l))),
    h('a', { class: 'list-row linkish', href: '#/goals/passes', style: { borderTop: '1px solid var(--rule)' } },
      h('div', { class: 'main' }, h('span', { class: 'title' }, 'Next pass'), h('span', { class: 'small muted' }, nextPassText(st))), icon('right', 18)));
  return { week, list, streak };
}

function nextPassText(st) {
  if (st.passes >= st.pass_cap) return `You have the most passes you can save (${st.pass_cap}).`;
  const wk = st.week;
  const runLeft = st.next_run_at - st.run;
  const bits = [];
  if (wk && wk.total) bits.push(`meet all ${wk.total} this week`);
  bits.push(`${runLeft} more counted week${runLeft === 1 ? '' : 's'} in a row`);
  return bits.join(', or ').replace(/^./, c => c.toUpperCase());
}

function weekStrip(hist) {
  const cls = { counted: 'm', pass: 'p', comeback: 'c', missed: 'x', paused: 'z', now: 'n' };
  return h('div', { class: 'week-strip', role: 'img', 'aria-label': `Last ${hist.length} weeks: ${hist.map(x => x.mark || 'none').join(', ')}` },
    hist.map((x, i) => h('span', { class: 'ws ' + (cls[x.mark] || 'e') }, h('i', null, x.mark === 'pass' ? icon('lock', 12) : x.mark === 'comeback' ? icon('sync', 12) : null),
      h('small', null, i === 0 || i === hist.length - 1 || i % 4 === 0 ? (x.mark === 'now' ? 'Now' : md(x.week)) : ''))));
}

function milestoneStrip() { return h('section', { class: 'card', id: 'ms-strip', 'aria-label': 'Milestones' }, h('div', { class: 'card-head' }, h('h2', null, 'Milestones'), h('a', { class: 'small', href: '#/milestones' }, 'See all'))); }
async function loadMilestoneStrip(root) {
  try {
    const { milestones } = await get('milestones');
    const el = root.querySelector('#ms-strip'); if (!el) return;
    const earned = milestones.filter(m => m.earned).sort((a, b) => (a.earned < b.earned ? 1 : -1)).slice(0, 3);
    const next = milestones.filter(m => !m.earned).sort((a, b) => b.pct - a.pct).slice(0, 3);
    el.append(h('div', { class: 'badge-grid six' }, [...earned, ...next].map(badgeTile)));
  } catch {}
}

/* ---------- goal detail ---------- */

async function renderGoal(root, id) {
  root.replaceChildren(loading());
  await loadSummary();
  const { goal: g } = await get('game/goal', { id });
  const pts = g.series.filter(p => p.value != null);
  const n = Math.max(2, Math.round((new Date(g.end_date) - new Date(g.start_date)) / (7 * 86400000)) + 1);
  const actual = Array.from({ length: n }, (_, i) => { const p = g.series[i]; return p && p.value != null ? shown(g, p.value) : null; });
  const pace = Array.from({ length: n }, (_, i) => g.start == null ? null : shown(g, g.start + (g.target - g.start) * (i / (n - 1))));
  const [lbl, cls] = STATE[g.state] || ['', ''];
  const leftWeeks = Math.max(0, Math.round((new Date(g.end_date) - new Date(todayISO())) / (7 * 86400000)));
  root.replaceChildren(
    pageHead(`Goal · ${md(g.start_date)} to ${md(g.end_date)}`, g.name, [h('a', { class: 'btn sm ghost', href: `#/goals/edit/${g.id}` }, 'Edit')]),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Progress' },
        h('div', { class: 'card-head' }, h('h2', null, g.state === 'ahead' || g.state === 'behind' ? `${lbl} of pace by ${goalText(g, Math.abs(g.gap)).replace(/^-/, '')}` : lbl), h('span', { class: 'tag ' + cls }, lbl)),
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' } }, h('span', { class: 'num', style: { fontSize: '44px' } }, goalText(g, g.current)),
          h('span', { class: 'small muted' }, `target ${goalText(g, g.target)} · started at ${goalText(g, g.start)}`)),
        g.reward ? h('p', { class: 'fast-reward', style: { margin: 0 } }, g.state === 'hit' ? 'You earned: ' : 'Reward: ', h('b', null, g.reward)) : null,
        bar(g.pct),
        pts.length ? chart({ n, w: 640, h: 220, lines: [{ values: pace, color: 'var(--dot)', dash: '5 5', width: 2 }, { values: actual, color: 'var(--primary)', endDot: true }], dots: [{ values: actual, color: 'var(--primary)' }],
          xLabels: [{ i: 0, text: md(g.start_date) }, { i: n - 1, text: md(g.end_date) }], yFormat: (v) => (g.metric === 'cardio_time' ? fmtHold(Math.round(v)) : fmt1(v)), label: `${g.name}: progress against the pace line` }) : h('p', { class: 'note' }, 'Log the measurement to see progress.'),
        h('div', { class: 'legend' }, h('span', null, h('i', { style: { background: 'var(--primary)' } }), 'You'), h('span', null, h('i', { style: { background: 'var(--dot)' } }), 'Pace to the target'))),
      h('section', { class: 'card', 'aria-label': 'What is left' }, h('div', { class: 'grid-3' },
        h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '26px' } }, g.state === 'hit' ? 'Done' : goalText(g, Math.abs(g.target - (g.current ?? g.start ?? g.target))).replace(/^-/, '')), h('span', { class: 'label' }, 'To go')),
        h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '26px' } }, `${leftWeeks} wk`), h('span', { class: 'label' }, 'Left')),
        h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '26px' } }, g.weekly_needed == null ? '-' : goalText(g, Math.abs(g.weekly_needed)).replace(/^-/, '')), h('span', { class: 'label' }, 'Needed a week')))),
      h('div', { class: 'row', style: { gap: '8px' } },
        g.status === 'active' ? h('button', { class: 'btn', onclick: async () => { if (await confirmSheet('End this goal early?', 'It moves to Finished.', 'End goal')) { await post('game/end', { id: g.id }); location.hash = '#/goals'; } } }, 'End early') : null,
        h('button', { class: 'btn ghost danger', onclick: async () => { if (await confirmSheet('Delete this goal?', 'Its history goes too.')) { await post('game/delete', { id: g.id }); location.hash = '#/goals'; } } }, 'Delete'))));
}

/* ---------- add or edit ---------- */

async function renderNew(root, kind, id) {
  root.replaceChildren(loading());
  await loadSummary();
  const [game, exs, habits, routines, labs] = await Promise.all([get('game'), get('exercises'), get('habits').catch(() => ({ all: [] })), get('routines').catch(() => ({ routines: [] })), get('labs').catch(() => ({ labs: [] }))]);
  const existing = id ? [...game.goals, ...game.challenges].find(x => x.id === id) : null;
  if (id && !existing) { root.replaceChildren(pageHead('Goals', 'Not found')); return; }
  kind = existing ? existing.kind : kind;
  const circuits = [];
  for (const r of routines.routines) for (const b of r.blocks || []) if (b.cid && !circuits.some(c => c.cid === b.cid)) circuits.push({ cid: b.cid, name: b.name || r.name });
  const markers = [...new Set(labs.labs.map(l => l.marker))].sort();
  const checkHabits = (habits.all || []).filter(x => x.kind === 'check' && x.active);
  const GOALS = [['weight', 'Weight'], ['measurement', 'Body measurement'], ['lift', 'A lift (e1RM)'], ['circuit', 'Circuit total'], ['cardio_time', 'Run, walk or bike time'], ['habit_count', 'Habit count'], ['lab', 'Lab value'],
    ['fast_count', 'Number of fasts'], ['fast_hours', 'Fasting hours'], ['fast_longest', 'Longest fast']];
  const CHAL = [['workouts', 'Workouts'], ['cardio', 'Cardio sessions'], ['steps_avg', 'Steps average'], ['protein_days', 'Protein days'], ['fiber_days', 'Fiber days'], ['calorie_days', 'Calories on target'],
    ['sleep_nights', 'Sleep nights'], ['habit_days', 'Habit days'], ['logged_days', 'Days logged'], ['fast_days', 'Fasting days']];
  let metric = existing?.metric || (kind === 'goal' ? 'weight' : 'workouts');
  const form = h('form', { class: 'stack', style: { maxWidth: '640px' } });
  const typeSw = existing ? null : h('div', { class: 'type-switch', role: 'radiogroup', 'aria-label': 'Type' },
    [['goal', 'Goal', 'A measurement with an end date'], ['challenge', 'Challenge', 'An ongoing target, no end date']].map(([k, l, d]) =>
      h('a', { role: 'radio', 'aria-checked': String(kind === k), href: `#/goals/new/${k}`, class: kind === k ? 'on' : '' }, h('b', null, l), h('span', null, d))));
  const kindGrid = h('div', { class: 'kind-grid', role: 'radiogroup', 'aria-label': kind === 'goal' ? 'What to measure' : 'What to keep doing' });
  const fields = h('div', { class: 'stack', style: { gap: '10px' } });
  const name = h('input', { class: 'input', maxlength: 120, value: existing?.name || '', 'aria-label': 'Name' });
  let nameTouched = !!existing;
  name.addEventListener('input', () => { nameTouched = true; });
  const today = todayISO();
  const v = {}; // inputs
  const inp = (k, val, attrs = {}) => (v[k] = h('input', { class: 'input', value: val ?? '', ...attrs }));
  const selI = (k, opts, cur) => (v[k] = h('select', { class: 'input' }, opts.map(([o, l]) => h('option', { value: o, selected: String(o) === String(cur) }, l))));
  const lab = (l, el, hint) => h('label', { class: 'field' }, l, el, hint ? h('span', { class: 'tiny muted' }, hint) : null);
  const hint = h('p', { class: 'goal-hint', hidden: true });
  const nowVal = () => {
    const cur = {
      weight: state.model?.trendKg ?? null,
    }[metric];
    return cur;
  };
  const suggestName = () => {
    if (nameTouched) return;
    const t = v.target?.value;
    const map = {
      weight: () => `Weight ${t || '…'} ${wUnit()}`, measurement: () => `${(MEAS.find(m => m[0] === v.ref?.value) || [, 'Waist'])[1]} ${t || '…'}${v.ref?.value === 'body_fat' ? '%' : ` ${imperial() ? 'in' : 'cm'}`}`,
      lift: () => `${exs.exercises.find(e => e.id === +v.ref?.value)?.name || 'Lift'} ${t || '…'} ${wUnit()}`, circuit: () => `${circuits.find(c => c.cid === v.ref?.value)?.name || 'Circuit'} ${t || '…'} reps`,
      cardio_time: () => `${(DISTS.find(d => String(d[0]) === v.dist?.value) || [, '1 mile'])[1]} under ${t || '…'}`, habit_count: () => `${checkHabits.find(x => x.id === +v.ref?.value)?.name || 'Habit'} ${t || '…'} days`,
      lab: () => `${v.ref?.value || 'Lab'} ${t || '…'}`,
      fast_count: () => `${t || '…'} fasts of ${v.thr?.value || 16} h`, fast_hours: () => `${t || '…'} hours fasted`, fast_longest: () => `A ${t || '…'}-hour fast`,
      fast_days: () => `Meet my fasting goal ${v.per?.value || 5} days a week`,
      workouts: () => `Lift ${v.per?.value || 4} times a week`, cardio: () => `Cardio ${v.per?.value || 2} times a week`, steps_avg: () => `Average ${fmt0(+v.thr?.value || 9000)} steps`,
      protein_days: () => `${v.thr?.value ? `${v.thr.value} g` : 'Protein target'} protein, ${v.per?.value || 5} days a week`, fiber_days: () => `${v.thr?.value || 30} g fiber, ${v.per?.value || 5} days a week`,
      calorie_days: () => `Calories on target, ${v.per?.value || 5} days a week`, sleep_nights: () => `Sleep ${v.thr?.value || 7}h+ ${v.per?.value || 5} nights a week`,
      habit_days: () => `${checkHabits.find(x => x.id === +v.ref?.value)?.name || 'Habit'}, ${v.per?.value || 5} days a week`, logged_days: () => `Log food ${v.per?.value || 7} days a week`,
    };
    name.value = (map[metric] || (() => ''))();
  };
  const drawKinds = () => kindGrid.replaceChildren(...(kind === 'goal' ? GOALS : CHAL).map(([k, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(metric === k), disabled: !!existing && existing.metric !== k,
    onclick: () => { metric = k; drawKinds(); drawFields(); } }, l)));
  const drawFields = () => {
    Object.keys(v).forEach(k => delete v[k]);
    const e = existing && existing.metric === metric ? existing : null;
    const rows = [];
    if (kind === 'goal') {
      if (metric === 'measurement') rows.push(lab('Measurement', selI('ref', MEAS, e?.ref || 'waist')));
      if (metric === 'lift') rows.push(lab('Exercise', selI('ref', exs.exercises.filter(x => ['lift', 'olympic'].includes(x.kind || 'lift')).map(x => [x.id, x.name]), e?.ref)));
      if (metric === 'circuit') rows.push(circuits.length ? lab('Circuit', selI('ref', circuits.map(c => [c.cid, c.name]), e?.ref)) : h('p', { class: 'note' }, 'Save a circuit in a routine first.'));
      if (metric === 'cardio_time') rows.push(h('div', { class: 'grid-2' }, lab('Activity', selI('act', [['Run', 'Run'], ['Walk', 'Walk'], ['Bike', 'Bike'], ['Row', 'Row'], ['Swim', 'Swim']], (e?.ref || 'Run').split('|')[0])),
        lab('Distance', selI('dist', DISTS.map(([m, l]) => [m, l]), e?.threshold || 1609.34))));
      if (metric === 'habit_count') rows.push(checkHabits.length ? lab('Habit', selI('ref', checkHabits.map(x => [x.id, x.name]), e?.ref)) : h('p', { class: 'note' }, 'Add a tick-off habit first.'));
      if (metric === 'lab') rows.push(markers.length ? lab('Marker', selI('ref', markers.map(m => [m, m]), e?.ref)) : h('p', { class: 'note' }, 'Add lab results first.'));
      if (metric === 'fast_count') rows.push(lab('Each at least (hours)', inp('thr', e?.threshold ?? 16, { inputmode: 'decimal' }), 'Fasts that end from today count'));
      const unit = metric === 'weight' || metric === 'lift' ? wUnit() : metric === 'measurement' ? '' : metric === 'cardio_time' ? 'm:ss' : metric === 'circuit' ? 'reps' : metric === 'habit_count' ? 'days'
        : metric === 'fast_count' ? 'fasts' : metric.startsWith('fast_') ? 'hours' : '';
      const tval = e ? (metric === 'cardio_time' ? fmtHold(e.target) : +(shown(e, e.target)).toFixed(1)) : '';
      rows.push(h('div', { class: 'grid-2' }, lab(`Target${unit ? ` (${unit})` : ''}`, inp('target', tval, { inputmode: metric === 'cardio_time' ? 'text' : 'decimal', placeholder: metric === 'cardio_time' ? '7:59' : '' })),
        lab('End date', inp('end', e?.end_date || addDays(today, metric.startsWith('fast_') ? 35 : 70), { type: 'date', min: addDays(today, 1) }))));
      rows.push(lab('Your reward (optional)', inp('reward', e?.reward || '', { maxlength: 120, placeholder: 'New lifting belt' }), 'Shown on the goal, and celebrated when you finish'));
    } else {
      if (metric === 'habit_days') rows.push(checkHabits.length ? lab('Habit', selI('ref', checkHabits.map(x => [x.id, x.name]), e?.ref)) : h('p', { class: 'note' }, 'Add a tick-off habit first.'));
      const thrLabel = { steps_avg: 'Average steps at least', protein_days: 'Protein at least (g)', fiber_days: 'Fiber at least (g)', sleep_nights: 'Sleep at least (hours)' }[metric];
      const perLabel = { workouts: 'Sessions a week', cardio: 'Sessions a week', sleep_nights: 'Nights a week' }[metric] || 'Days a week';
      const thrDef = { steps_avg: 9000, protein_days: '', fiber_days: 30, sleep_nights: 7 }[metric];
      rows.push(h('div', { class: 'grid-2' },
        thrLabel ? lab(thrLabel, inp('thr', e?.threshold ?? thrDef, { inputmode: 'decimal', placeholder: metric === 'protein_days' ? 'your target' : '' }), metric === 'protein_days' ? 'Leave blank to use your protein target' : null) : null,
        metric !== 'steps_avg' ? lab(perLabel, selI('per', [1, 2, 3, 4, 5, 6, 7].map(n => [n, String(n)]), e?.per_week ?? ({ workouts: 4, cardio: 2, logged_days: 7 }[metric] || 5))) : null));
      rows.push(h('label', { class: 'check-row' }, (v.counts = h('input', { type: 'checkbox', checked: e ? e.counts : true })), h('span', null, h('span', { style: { fontWeight: 600 } }, 'Counts toward the week'), h('br'), h('span', { class: 'tiny muted' }, 'Part of the weekly rule and your week streak'))));
    }
    rows.push(h('label', { class: 'check-row' }, (v.today = h('input', { type: 'checkbox', checked: e ? e.show_today : true })), h('span', { style: { fontWeight: 600 } }, 'Show on Today')));
    fields.replaceChildren(...rows);
    fields.querySelectorAll('input, select').forEach(el => el.addEventListener('input', () => { suggestName(); paceHint(); }));
    fields.querySelectorAll('select').forEach(el => el.addEventListener('change', () => { suggestName(); paceHint(); }));
    suggestName(); paceHint();
  };
  const paceHint = () => {
    hint.hidden = true;
    if (kind !== 'goal' || metric !== 'weight' || !v.target?.value || !state.model?.trendKg) return;
    const nowD = toDisplayW(state.model.trendKg), t = parseFloat(v.target.value);
    const weeks = Math.max(1, (new Date(v.end.value) - new Date(today)) / (7 * 86400000));
    hint.hidden = false;
    hint.textContent = `${fmt1(Math.abs(nowD - t))} ${wUnit()} in ${Math.round(weeks)} weeks: about ${fmt1(Math.abs(nowD - t) / weeks)} ${wUnit()} a week.`;
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = { id: existing?.id, kind, metric, name: name.value.trim(), show_today: v.today?.checked };
    if (kind === 'goal') {
      body.ref = metric === 'cardio_time' ? v.act.value : v.ref?.value;
      if (metric === 'cardio_time') body.threshold = +v.dist.value;
      if (metric === 'fast_count') body.threshold = +v.thr?.value || 16;
      body.reward = v.reward?.value.trim() || '';
      body.target = stored(metric, body.ref, v.target?.value);
      body.end_date = v.end?.value;
      if (body.target == null || Number.isNaN(body.target)) { toast('Enter a target', 'error'); return; }
    } else {
      body.ref = v.ref?.value; body.threshold = v.thr?.value ? +v.thr.value : null; body.per_week = v.per ? +v.per.value : 1; body.counts = v.counts?.checked;
    }
    try {
      await post('game/save', body); markStale();
      toast(existing ? 'Saved' : kind === 'goal' ? 'Goal added' : 'Challenge added');
      location.hash = kind === 'goal' ? '#/goals' : '#/goals/challenges';
    } catch (err) { toast(err.message, 'error'); }
  };
  drawKinds(); drawFields();
  form.append(...[
    typeSw,
    h('section', { class: 'card' }, h('h2', null, kind === 'goal' ? 'What to measure' : 'What to keep doing'), kindGrid),
    h('section', { class: 'card' }, h('h2', null, kind === 'goal' ? 'Target' : 'Each week'), fields, hint),
    h('section', { class: 'card' }, lab('Name', name)),
    kind === 'challenge' ? h('p', { class: 'note small' }, 'No end date. Each week it is met adds to its own streak. Pause or remove it any time.') : null,
    h('div', { class: 'row', style: { gap: '8px' } }, h('button', { class: 'btn primary', type: 'submit' }, existing ? 'Save' : kind === 'goal' ? 'Add goal' : 'Add challenge'),
      existing ? h('button', { class: 'btn ghost danger', type: 'button', onclick: async () => {
        if (!(await confirmSheet(`Remove ${existing.name}?`, kind === 'challenge' ? 'Past weeks keep their results.' : 'Its history goes too.', 'Remove'))) return;
        await post(kind === 'challenge' ? 'game/end' : 'game/delete', { id: existing.id }); location.hash = kind === 'goal' ? '#/goals' : '#/goals/challenges';
      } }, 'Remove') : null)].filter(Boolean));
  root.replaceChildren(pageHead('Goals and challenges', existing ? `Edit ${kind}` : kind === 'goal' ? 'New goal' : 'New challenge'), form);
}

/* ---------- manage challenges ---------- */

async function renderManage(root) {
  root.replaceChildren(loading());
  await loadSummary();
  const g = await get('game');
  const s = state.settings.game;
  const save = async (patch) => { await post('settings', { game: { ...state.settings.game, ...patch } }); markStale(); await loadSummary(true); renderManage(root); };
  const total = g.challenges.filter(c => c.counts).length;
  root.replaceChildren(
    pageHead('Challenges', 'Edit challenges'),
    h('div', { class: 'stack', style: { maxWidth: '640px' } },
      h('section', { class: 'card' }, h('h2', null, 'Challenges'), h('span', { class: 'small muted' }, 'Up to 6. Each one fills in from what you already log.'),
        g.challenges.length ? h('div', { class: 'list' }, g.challenges.map(c => h('a', { class: 'list-row linkish', href: `#/goals/edit/${c.id}` },
          h('div', { class: 'main' }, h('span', { class: 'title' }, c.name), h('span', { class: 'small muted' }, c.counts ? 'Counts toward the week' : 'Tracked on its own')), icon('right', 18)))) : null,
        g.challenges.length < 6 ? h('a', { class: 'btn', href: '#/goals/new/challenge', style: { alignSelf: 'flex-start' } }, icon('plus', 16), 'Add a challenge') : null),
      h('section', { class: 'card' }, h('h2', null, 'A week counts when'),
        h('div', { class: 'chip-row', role: 'group' }, [...new Set([total, Math.max(1, total - 1), Math.max(1, total - 2)])].filter(n => n > 0).map(n =>
          h('button', { class: 'chip', 'aria-pressed': String(Math.min(s.rule, total) === n), onclick: () => save({ rule: n }) }, n === total ? 'All met' : `${n} of ${total}`)))),
      h('section', { class: 'card', style: { gap: 0 } },
        [['follow_schedule', 'Follow my schedule', 'Moving or skipping a session changes the lifting challenge'], ['deload_light', 'Lighter in deload weeks', 'Half the sessions, 80% of the step target']].map(([k, l, d]) =>
          h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: !!s[k], onchange: (e) => save({ [k]: e.target.checked }) }), h('span', null, h('span', { style: { fontWeight: 600 } }, l), h('br'), h('span', { class: 'tiny muted' }, d)))),
        h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: !!(s.pause_until && s.pause_until >= todayISO()), onchange: (e) => save({ pause_until: e.target.checked ? addDays(todayISO(), 13) : null }) }),
          h('span', null, h('span', { style: { fontWeight: 600 } }, 'Sick or travelling'), h('br'), h('span', { class: 'tiny muted' }, s.pause_until && s.pause_until >= todayISO() ? `Paused until ${md(s.pause_until)}. Nothing counts or breaks.` : 'Pause for 2 weeks. Nothing counts or breaks.'))),
        h('a', { class: 'list-row linkish', href: '#/goals/passes', style: { borderTop: '1px solid var(--rule)' } }, h('div', { class: 'main' }, h('span', { class: 'title' }, 'Passes'), h('span', { class: 'small muted' }, `${g.state.passes} of ${g.state.pass_cap}. Earned, not given.`)), icon('right', 18)))));
}

/* ---------- passes ---------- */

async function renderPasses(root) {
  root.replaceChildren(loading());
  const g = await get('game');
  const st = g.state, wk = st.week;
  const slot = (full) => h('span', { class: 'pass-slot ' + (full ? 'full' : ''), 'aria-hidden': 'true' }, icon('lock', full ? 26 : 22));
  const ev = { earned_perfect: ['Earned', 'Perfect week'], earned_run: ['Earned', 'Steady run of counted weeks'], used: ['Used', 'Covered a missed week'], comeback: ['Comeback', 'A missed week repaired by the next one counting'], ended: ['Streak ended', 'Two missed weeks in a row'] };
  root.replaceChildren(
    pageHead('Challenges', 'Passes'),
    h('div', { class: 'stack', style: { maxWidth: '640px' } },
      h('section', { class: 'card', 'aria-label': 'Passes saved' },
        h('div', { style: { display: 'flex', gap: '12px', alignItems: 'center' } }, ...Array.from({ length: st.pass_cap }, (_, i) => slot(i < st.passes)),
          h('div', { class: 'stat', style: { marginLeft: '6px' } }, h('span', { class: 'num', style: { fontSize: '28px' } }, `${st.passes} of ${st.pass_cap}`), h('span', { class: 'label' }, 'passes saved'))),
        h('p', null, 'A pass covers one missed week so your streak carries on. It is used for you, never two weeks in a row.')),
      st.passes >= st.pass_cap ? h('section', { class: 'card', 'aria-label': 'Next pass' }, h('h2', null, 'Next pass'), h('p', { class: 'note' }, `You have the most you can save (${st.pass_cap}). The next one is earned after a pass is used.`)) :
      h('section', { class: 'card', 'aria-label': 'Next pass' }, h('h2', null, 'Next pass'),
        wk && wk.total ? h('div', { class: 'stack', style: { gap: '6px' } }, h('div', { class: 'card-head' }, h('b', null, 'Perfect week'), h('b', null, `${wk.met} of ${wk.total}`)), bar((wk.met / wk.total) * 100), h('span', { class: 'small muted' }, `Meet all ${wk.total} challenges this week`)) : null,
        h('div', { class: 'stack', style: { gap: '6px', borderTop: '1px solid var(--rule)', paddingTop: '10px' } }, h('div', { class: 'card-head' }, h('b', null, 'Steady run'), h('b', null, `${st.run} of ${st.next_run_at}`)),
          bar((st.run / st.next_run_at) * 100), h('span', { class: 'small muted' }, `${st.next_run_at - st.run} more counted week${st.next_run_at - st.run === 1 ? '' : 's'} in a row`))),
      h('section', { class: 'card', 'aria-label': 'How passes work' }, h('h2', null, 'How passes work'),
        h('div', { class: 'list' }, [['Perfect week: +1', 'Every challenge met, not just enough for the week to count.'], ['Steady run: +1', 'At 6 counted weeks in a row, then every 4 more (10, 14, 18…). Six weeks is about how long an exercise habit takes to form.'],
          ['Save up to 2', 'A backup you try not to spend. Passes past 2 are not kept.'], ['No pass? Comeback', 'Miss a week with no pass and the streak pauses. Make the next week count and it carries on. Two misses in a row end it.']].map(([t, d]) =>
          h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, t), h('span', { class: 'small muted' }, d)))))),
      st.events.length ? h('section', { class: 'card', 'aria-label': 'History' }, h('h2', null, 'History'),
        h('div', { class: 'list' }, st.events.map(e => h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, ev[e.kind]?.[0] || e.kind), h('span', { class: 'small muted' }, `${ev[e.kind]?.[1] || ''}, week of ${md(e.week)}`)))))) : null));
}

/* ---------- milestones ---------- */

function badgeTile(m) {
  return h('a', { class: 'badge-tile', href: `#/milestones/${encodeURIComponent(m.key)}` }, badge(m), h('b', null, m.name), h('span', { class: 'tiny muted' }, m.earned ? md(m.earned) : `${m.pct}%`));
}
export function badge(m, size = 56) {
  const icn = { train: 'train', trophy: 'trophy', flame: 'flame', food: 'food', target: 'target', weight: 'weight' }[m.icon] || 'trophy';
  if (m.earned) return h('span', { class: 'badge earned', style: { width: `${size}px`, height: `${size}px` }, 'aria-hidden': 'true' }, h('span', null, icon(icn, Math.round(size / 2.4))));
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const r = (size - 6) / 2, c = 2 * Math.PI * r;
  s.setAttribute('viewBox', `0 0 ${size} ${size}`); s.setAttribute('width', size); s.setAttribute('height', size);
  s.innerHTML = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--rule)" stroke-width="5"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--dot)" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(m.pct / 100) * c} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`;
  return h('span', { class: 'badge locked', style: { width: `${size}px`, height: `${size}px` }, 'aria-hidden': 'true' }, s, h('span', null, icon(icn, Math.round(size / 3))));
}

let msFilter = 'All';
async function renderMilestones(root, key) {
  root.replaceChildren(loading());
  const { milestones } = await get('milestones');
  if (milestones.some(m => m.earned && m.seen === false)) post('milestones/seen', {}).catch(() => {});
  if (key) {
    const m = milestones.find(x => x.key === key);
    if (!m) { root.replaceChildren(pageHead('Milestones', 'Not found')); return; }
    const family = milestones.filter(x => x.key.replace(/_[^_]+(_\d+)?$/, '') === m.key.replace(/_[^_]+(_\d+)?$/, '') && x.category === m.category && x.icon === m.icon && x.name.split(' ').slice(1).join(' ') === m.name.split(' ').slice(1).join(' '));
    const tiers = family.length > 1 ? family : [m];
    root.replaceChildren(pageHead('Milestones', m.name),
      h('div', { class: 'stack', style: { maxWidth: '640px' } },
        h('section', { class: 'card', style: { alignItems: 'center', textAlign: 'center' } }, badge(m, 96), h('h2', null, m.name),
          h('p', null, m.earned ? `Earned ${shortDate(m.earned)}.` : `${m.pct}% of the way.`), m.detail ? h('span', { class: 'small muted' }, m.detail) : null),
        tiers.length > 1 ? h('section', { class: 'card' }, h('h2', null, 'All tiers'), h('div', { class: 'list' }, tiers.map(t => h('a', { class: 'list-row', href: `#/milestones/${encodeURIComponent(t.key)}` }, badge(t, 44),
          h('div', { class: 'main' }, h('span', { class: 'title' }, t.name), h('span', { class: 'small muted' }, t.earned ? `Earned ${md(t.earned)}` : `${t.pct}%`)),
          t.earned ? h('span', { class: 'tag ok' }, 'Earned') : null)))) : null));
    return;
  }
  const cats = ['All', ...new Set(milestones.map(m => m.category))];
  const draw = () => {
    const shown = milestones.filter(m => msFilter === 'All' || m.category === msFilter);
    const earned = shown.filter(m => m.earned).sort((a, b) => (a.earned < b.earned ? 1 : -1));
    const locked = shown.filter(m => !m.earned).sort((a, b) => b.pct - a.pct);
    root.replaceChildren(pageHead('Progress', 'Milestones'),
      h('div', { class: 'stack' },
        h('section', { class: 'card' }, h('div', { class: 'grid-3' },
          h('div', { class: 'stat' }, h('span', { class: 'num' }, String(milestones.filter(m => m.earned).length)), h('span', { class: 'label' }, 'Earned')),
          h('div', { class: 'stat' }, h('span', { class: 'num' }, String(milestones.length)), h('span', { class: 'label' }, 'In all')),
          h('div', { class: 'stat' }, h('span', { class: 'num' }, String(milestones.filter(m => !m.earned && m.pct >= 90).length)), h('span', { class: 'label' }, 'Over 90%')))),
        h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Category' }, cats.map(c => h('button', { class: 'chip', 'aria-pressed': String(msFilter === c), onclick: () => { msFilter = c; draw(); } }, c))),
        locked.length ? h('section', { class: 'card' }, h('h2', null, 'Next up'), h('div', { class: 'list' }, locked.slice(0, 3).map(m => h('a', { class: 'list-row', href: `#/milestones/${encodeURIComponent(m.key)}` },
          h('div', { class: 'main' }, h('span', { class: 'title' }, m.name), bar(m.pct)), h('b', null, `${m.pct}%`))))) : null,
        earned.length ? h('section', { class: 'card' }, h('h2', null, 'Earned'), h('div', { class: 'badge-grid' }, earned.map(badgeTile))) : null,
        locked.length ? h('section', { class: 'card' }, h('h2', null, 'Still to earn'), h('div', { class: 'badge-grid' }, locked.map(badgeTile))) : null,
        h('p', { class: 'note small' }, 'Milestones are for real results. None reward training through low recovery or eating under your target.')));
  };
  draw();
}
