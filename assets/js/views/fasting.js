// Food > Fasting: a timer you start and end (or a daily schedule starts and ends), fasts added by hand for the
// past, the week, history, and Plan and schedule (#/food/fasting/settings). Also exports the Today card, the
// "end your fast?" question asked when food is logged, and the finish sheet for goals with a reward.
import { h, icon, toast, openSheet, confirmSheet, shortDate, fmt0 } from '../ui.js';
import { get, post } from '../api.js';
import { state, markStale } from '../store.js';
import { pageHead, loading } from '../components.js';
import { chart } from '../charts.js';

export const PLANS = [['14:10', '14:10', 840], ['16:8', '16:8', 960], ['18:6', '18:6', 1080], ['20:4', '20:4', 1200], ['omad', 'One meal (23:1)', 1380], ['custom', 'Custom', null]];
const planLabel = (p, min) => (p === 'custom' ? `${hm(min)} custom` : (PLANS.find(x => x[0] === p) || [, p])[1]);
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "16 h 05" from minutes. */
export function hm(min) {
  if (min == null) return '-';
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
const clockOf = (sec) => { const s = Math.max(0, Math.floor(sec)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const timeOf = (ts) => new Date(ts * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const dayOf = (ts) => { const d = new Date(ts * 1000); const t = new Date(); const y = new Date(Date.now() - 86400000);
  return d.toDateString() === t.toDateString() ? 'today' : d.toDateString() === y.toDateString() ? 'yesterday' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); };
const isoOf = (ts) => { const d = new Date(ts * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const localInput = (ts) => { const d = new Date(ts * 1000); return `${isoOf(ts)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fromInput = (v) => (v ? Math.floor(new Date(v).getTime() / 1000) : null);
const nowS = () => Math.floor(Date.now() / 1000);
const hmClock = (v) => { const [H, M] = v.split(':').map(Number); return new Date(2000, 0, 1, H, M).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase(); };

/** A progress ring with something in the middle. */
function ring(pct, size, sw, color, inner) {
  const r = (size - sw) / 2, c = 2 * Math.PI * r;
  const svg = h('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, 'aria-hidden': 'true', class: 'fast-ring-svg' },
    h('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'var(--rule)', 'stroke-width': sw }),
    h('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-dasharray': `${(c * Math.min(1, pct)).toFixed(1)} ${c.toFixed(1)}`, transform: `rotate(-90 ${size / 2} ${size / 2})` }));
  return h('span', { class: 'fast-ring', style: { width: `${size}px`, height: `${size}px` } }, svg, h('span', { class: 'fast-ring-in' }, inner));
}

/* ---------- shared actions ---------- */

async function endFast(after, endAt) {
  const r = await post('fasting/end', endAt ? { end_at: endAt } : {});
  markStale();
  const f = r.fast;
  const first = state.settings?.fasting?.first_meal !== false;
  // A finished goal gets its own sheet (with the first-meal link); otherwise a toast does.
  if (r.goals_done?.length) showCelebrations(r.goals_done, { firstMeal: first });
  else toast(`Fast saved: ${hm(f.minutes)}${f.met ? ', goal met' : `, ${hm(f.target_min - f.minutes)} short`}`, '', first ? { label: 'Log first meal', run: () => { location.hash = '#/food/diary'; } } : undefined);
  after?.();
  return r;
}

/** Asked right after food with calories goes into today's log during a fast. Registered in app.js. */
export function fastingPrompt(f) {
  const sh = openSheet({ title: 'End your fast?', body: (api) => {
    api.body.append(h('div', { class: 'stack' },
      h('p', { style: { margin: 0 } }, `You’ve fasted ${hm(f.minutes)} of your ${hm(f.target_min)} goal. That entry has about ${fmt0(f.kcal)} kcal.`),
      h('div', { class: 'grid-2' },
        h('button', { class: 'btn primary', onclick: async () => { sh.close(); try { await endFast(() => window.dispatchEvent(new Event('hashchange'))); } catch (e) { toast(e.message, 'error'); } } }, 'End fast now'),
        h('button', { class: 'btn', onclick: () => sh.close() }, 'Keep fasting')),
      h('p', { class: 'note small' }, 'The food stays logged either way. Water, black coffee and plain tea don’t ask.')));
  } });
}

/** The finish sheet for goals hit with (or without) a reward; each shows once. */
export function showCelebrations(list, { firstMeal = false } = {}) {
  if (!list?.length) return;
  const g = list[0];
  openSheet({ title: 'Nice work', onClose: () => { post('goals/celebrated', { ids: list.map(x => x.id) }).catch(() => {}); }, body: (api) => {
    api.body.append(h('div', { class: 'stack fast-done' },
      h('span', { class: 'fast-medal', 'aria-hidden': 'true' }, icon('timer', 34)),
      h('h3', null, `Goal done: ${g.name}`),
      g.finished_on ? h('p', { class: 'muted', style: { margin: 0 } }, `Finished ${shortDate(g.finished_on)}.`) : null,
      g.reward ? h('p', { class: 'fast-reward' }, h('b', null, `Your reward: ${g.reward}`)) : null,
      list.length > 1 ? h('p', { class: 'small muted', style: { margin: 0 } }, `And ${list.length - 1} more goal${list.length > 2 ? 's' : ''} done.`) : null,
      h('div', { class: 'grid-2' }, h('a', { class: 'btn', href: '#/goals/new/goal', onclick: () => api.close() }, 'Set a new goal'), h('button', { class: 'btn primary', onclick: () => api.close() }, 'Done')),
      firstMeal ? h('a', { class: 'btn ghost', href: '#/food/diary', onclick: () => api.close() }, 'Log your first meal') : null));
  } });
}

/** Start a fast: a plan or custom length, now or earlier. */
function startSheet(data, after, preset = null) {
  const f = data.settings;
  let plan = preset?.plan || f.plan;
  const sh = openSheet({ title: 'Start a fast', body: (api) => {
    const hours = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 1, max: 72, value: Math.floor(f.custom_min / 60), id: 'fs-h' });
    const mins = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 59, step: 5, value: f.custom_min % 60, id: 'fs-m' });
    const when = h('input', { class: 'input', type: 'datetime-local', id: 'fs-when', value: localInput(preset?.start_at || nowS()), max: localInput(nowS()) });
    let earlier = !!preset?.start_at;
    const chips = h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Plan' });
    const startChips = h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Started' });
    const custom = h('div', { class: 'stack', style: { gap: '8px' } });
    const whenBox = h('div', null, h('label', { class: 'field', for: 'fs-when' }, 'Started', when));
    const line = h('p', { style: { margin: 0, fontWeight: 500 } });
    const minutes = () => (plan === 'custom' ? (+hours.value || 0) * 60 + (+mins.value || 0) : PLANS.find(p => p[0] === plan)[2]);
    const startTs = () => (earlier ? fromInput(when.value) : nowS());
    const draw = () => {
      chips.replaceChildren(...PLANS.map(([k, l]) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(plan === k), onclick: () => { plan = k; draw(); } }, l)));
      startChips.replaceChildren(...[['now', 'Now'], ['earlier', 'Earlier']].map(([k, l]) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String((k === 'earlier') === earlier), onclick: () => { earlier = k === 'earlier'; draw(); } }, l)));
      custom.hidden = plan !== 'custom';
      whenBox.hidden = !earlier;
      const m = minutes(), s = startTs();
      line.textContent = m ? `${hm(m)} fasting. ${earlier ? 'From that start' : `Starting now (${timeOf(nowS())})`}, you reach the goal at ${timeOf(s + m * 60)} ${dayOf(s + m * 60)}.` : 'Enter a length.';
    };
    [hours, mins, when].forEach(x => x.addEventListener('input', draw));
    custom.append(h('div', { class: 'grid-2' }, h('label', { class: 'field', for: 'fs-h' }, 'Hours', hours), h('label', { class: 'field', for: 'fs-m' }, 'Minutes', mins)),
      h('p', { class: 'note small' }, 'Up to 72 hours.'));
    draw();
    api.body.append(h('div', { class: 'stack' }, chips, custom, line,
      h('div', { class: 'stack', style: { gap: '8px', borderTop: '1px solid var(--rule)', paddingTop: '12px' } }, h('b', null, 'Started'), startChips, whenBox),
      h('button', { class: 'btn primary block', onclick: async () => {
        const m = minutes(), s = startTs();
        if (!m || m < 60 || m > 4320) { toast('A fast is 1 to 72 hours', 'error'); return; }
        if (!s || s > nowS() + 60) { toast('The start can’t be in the future', 'error'); return; }
        if (m > 1440 && !(await confirmSheet('A fast over 24 hours', 'Longer fasts aren’t right for everyone, especially with diabetes, low blood pressure, pregnancy, a history of disordered eating or medicines that need food. Check with your doctor if any apply. Drink water through the fast, and stop if you feel faint, dizzy or unwell.', 'Start it'))) return;
        try {
          await post('fasting/start', { plan, target_min: m, start_at: s, sched_key: preset?.sched_key || null });
          markStale(); sh.close(); toast(`Fast started. Goal at ${timeOf(s + m * 60)}`); after?.();
        } catch (e) { toast(e.message, 'error'); }
      } }, icon('timer', 18), 'Start fast'),
      h('p', { class: 'note small' }, 'This plan becomes your usual one. The schedule, if it’s on, keeps its own times.')));
  } });
}

/** Add a past fast, or change one (a running fast: its start and goal only). */
function editSheet(data, fast, after) {
  const running = fast?.open;
  let plan = fast?.plan || data.settings.plan;
  const sh = openSheet({ title: fast ? (running ? 'Change this fast' : 'Change a fast') : 'Add a past fast', body: (api) => {
    const now = nowS();
    const s0 = fast?.start_at ?? now - 17 * 3600, e0 = fast?.end_at ?? (fast ? null : now - 3600);
    const sIn = h('input', { class: 'input', type: 'datetime-local', id: 'fe-s', value: localInput(s0), max: localInput(now) });
    const eIn = running ? null : h('input', { class: 'input', type: 'datetime-local', id: 'fe-e', value: localInput(e0), max: localInput(now) });
    const cust = h('input', { class: 'input', type: 'number', min: 1, max: 168, id: 'fe-c', value: Math.round((fast?.target_min ?? data.settings.custom_min) / 60) });
    const note = h('input', { class: 'input', id: 'fe-n', maxlength: 200, value: fast?.note || '', placeholder: 'Travel day' });
    const len = h('span', { class: 'num', style: { fontSize: '30px' } });
    const verdict = h('p', { style: { margin: 0, fontWeight: 700 } });
    const chips = h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Goal' });
    const custBox = h('label', { class: 'field', for: 'fe-c' }, 'Goal (hours)', cust);
    const target = () => (plan === 'custom' ? Math.round((+cust.value || 0) * 60) : PLANS.find(p => p[0] === plan)[2]);
    const draw = () => {
      chips.replaceChildren(...PLANS.map(([k, l]) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(plan === k), onclick: () => { plan = k; draw(); } }, l)));
      custBox.hidden = plan !== 'custom';
      const s = fromInput(sIn.value), e = running ? nowS() : fromInput(eIn.value);
      const m = s && e ? (e - s) / 60 : null;
      len.textContent = m != null && m > 0 ? hm(m) : '-';
      const t = target();
      verdict.textContent = m == null || m <= 0 ? 'The end must be after the start.' : m >= t ? `Goal met: ${hm(m - t)} over ${hm(t)}` : `${hm(t - m)} short of ${hm(t)}`;
      verdict.style.color = m != null && m > 0 && m >= t ? 'var(--green)' : 'var(--muted)';
    };
    [sIn, eIn, cust].filter(Boolean).forEach(x => x.addEventListener('input', draw));
    draw();
    api.body.append(h('div', { class: 'stack' },
      h('label', { class: 'field', for: 'fe-s' }, 'Started', sIn),
      eIn ? h('label', { class: 'field', for: 'fe-e' }, 'Ended', eIn) : h('p', { class: 'note small' }, 'Still running. End it from the timer.'),
      h('div', { class: 'card-head', style: { alignItems: 'baseline', borderTop: '1px solid var(--rule)', paddingTop: '12px' } }, h('span', { class: 'muted' }, running ? 'So far' : 'Length'), len),
      h('b', null, 'Goal'), chips, custBox, verdict,
      h('label', { class: 'field', for: 'fe-n' }, 'Note (optional)', note),
      h('button', { class: 'btn primary block', onclick: async () => {
        const body = { id: fast?.id, start_at: fromInput(sIn.value), plan, target_min: target(), note: note.value };
        if (!running) body.end_at = fromInput(eIn.value);
        try {
          const r = await post('fasting/save', body);
          markStale(); sh.close(); toast(fast ? 'Saved' : 'Fast added');
          if (r.goals_done?.length) showCelebrations(r.goals_done);
          after?.();
        } catch (e) { toast(e.message, 'error'); }
      } }, fast ? 'Save' : 'Save fast'),
      fast && !running ? h('button', { class: 'btn ghost danger block', onclick: async () => {
        try {
          const r = await post('fasting/delete', { id: fast.id });
          markStale(); sh.close(); after?.();
          toast(`Deleted the ${hm(fast.minutes)} fast`, '', { label: 'Undo', run: async () => { await post('fasting/restore', r.deleted); markStale(); after?.(); } });
        } catch (e) { toast(e.message, 'error'); }
      } }, 'Delete') : null,
      h('p', { class: 'note small' }, 'Fasts can’t overlap. Ones you add count toward goals and challenges like timed ones.')));
  } });
}

/* ---------- the screen ---------- */

export async function render(root, params = []) {
  if (params[0] === 'settings') return renderSettings(root);
  root.replaceChildren(loading());
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  let data = await get('fasting');
  let timer = null;
  const refresh = async () => { data = await get('fasting'); draw(); };
  const draw = () => {
    clearInterval(timer);
    const f = data.settings, cur = data.current;
    const planMin = PLANS.find(p => p[0] === f.plan)?.[2] ?? f.custom_min;
    const big = h('span', { class: 'fast-big' }), sub = h('span', { class: 'small muted' }), top = h('span', { class: 'small muted', style: { fontWeight: 600 } });
    const ringBox = h('div', { class: 'fast-ring-box' });
    const toGo = h('b', { class: 'num' });
    const paint = () => {
      if (!root.isConnected) { clearInterval(timer); return; }
      if (cur) {
        const el = nowS() - cur.start_at, goal = cur.target_min * 60;
        ringBox.replaceChildren(ring(el / goal, 240, 16, el >= goal ? 'var(--green)' : 'var(--primary)', h('span', { class: 'fast-ring-text' }, top, big, sub)));
        top.textContent = `Fasting · ${planLabel(cur.plan, cur.target_min)}`;
        big.textContent = clockOf(el);
        sub.textContent = el >= goal ? `Goal met, +${hm((el - goal) / 60)}` : `of ${clockOf(goal)}`;
        toGo.textContent = el >= goal ? 'Done' : hm((goal - el) / 60);
      } else {
        const last = data.history[0];
        ringBox.replaceChildren(ring(0, 240, 16, 'var(--primary)', h('span', { class: 'fast-ring-text' }, top, big, sub)));
        top.textContent = 'Not fasting';
        big.textContent = last ? hm((nowS() - last.end_at) / 60).replace(' h ', ':') : '0:00';
        sub.textContent = last ? 'since your last fast' : 'Eating window open';
      }
    };
    paint();
    timer = setInterval(paint, 1000);
    const timerCard = h('section', { class: 'card fast-timer', 'aria-label': 'Timer' }, ringBox, ...(cur ? [
      h('div', { class: 'fast-stats' },
        h('span', null, h('b', { class: 'num' }, timeOf(cur.start_at)), h('span', { class: 'tiny muted' }, `Started ${dayOf(cur.start_at)}`)),
        h('span', null, h('b', { class: 'num' }, timeOf(cur.goal_at)), h('span', { class: 'tiny muted' }, `Goal ${dayOf(cur.goal_at)}`)),
        h('span', null, toGo, h('span', { class: 'tiny muted' }, 'To go'))),
      h('div', { class: 'grid-2' },
        h('button', { class: 'btn primary', onclick: async () => {
          if (nowS() < cur.goal_at && !(await confirmSheet('End your fast early?', `You’re ${hm((cur.goal_at - nowS()) / 60)} short of your goal. It’s saved, marked short.`, 'End fast'))) return;
          try { await endFast(refresh); } catch (e) { toast(e.message, 'error'); }
        } }, 'End fast'),
        h('button', { class: 'btn', onclick: () => editSheet(data, cur, refresh) }, 'Edit start')),
      h('p', { class: 'note small' }, cur.source === 'schedule' ? `On your schedule: it ends on its own at ${timeOf(cur.goal_at)}. Logging food with calories asks whether to end it.` : 'Logging food with calories asks whether to end it. Water, black coffee and plain tea don’t.'),
    ] : [
      h('button', { class: 'btn primary block', onclick: () => startSheet(data, refresh) }, icon('timer', 18), `Start a ${planLabel(f.plan, planMin)} fast`),
      data.next ? h('p', { class: 'note small', style: { textAlign: 'center' } }, `Next scheduled fast: ${timeOf(data.next.start_at)} ${dayOf(data.next.start_at)}${f.schedule.confirm ? ', when you confirm' : ''}.`) : null,
    ]));

    const vals = data.days.map(d => d.minutes / 60);
    const labels = data.days.map(d => new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }));
    const met = data.days.filter(d => d.met).length, tried = data.days.filter(d => d.minutes > 0 && !d.open).length;
    const weekCard = h('section', { class: 'card', 'aria-label': 'This week' },
      h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Last 7 days'), h('span', { class: 'badge ' + (met ? 'ok' : '') }, `${met} of ${Math.max(tried, met)} met`)),
      chart({ n: 7, w: matchMedia('(min-width: 1024px)').matches ? 360 : 640, h: 170, bars: [{ values: vals.map(v => Math.max(v, 0)), colorFn: (v, i) => (data.days[i].met ? 'var(--green)' : data.days[i].open ? 'var(--soft-primary)' : v > 0 ? 'var(--soft-kcal)' : 'var(--rule)') }],
        hline: { value: planMin / 60, color: 'var(--muted)' }, yMin: 0, xLabels: labels.map((l, i) => ({ i, text: l })), yFormat: (v) => `${fmt0(v)} h`,
        label: `Hours fasted each of the last 7 days: ${data.days.map((d, i) => `${labels[i]} ${hm(d.minutes)}`).join(', ')}` }),
      h('div', { class: 'legend' }, h('span', null, h('i', { style: { background: 'var(--green)' } }), 'Goal met'), h('span', null, h('i', { style: { background: 'var(--soft-kcal)' } }), 'Short'),
        h('span', null, h('i', { style: { background: 'var(--soft-primary)' } }), 'Running'), h('span', null, h('i', { style: { width: '14px', height: '2px', background: 'var(--muted)' } }), `${hm(planMin).replace(' 00', '')} goal`)),
      h('div', { class: 'fast-stats' },
        h('span', null, h('b', { class: 'num' }, data.stats.avg_min ? hm(data.stats.avg_min) : '-'), h('span', { class: 'tiny muted' }, 'Average, 30 days')),
        h('span', null, h('b', { class: 'num' }, data.stats.longest_min ? hm(data.stats.longest_min) : '-'), h('span', { class: 'tiny muted' }, 'Longest, 30 days')),
        h('span', null, h('b', { class: 'num' }, String(data.stats.streak)), h('span', { class: 'tiny muted' }, 'Days in a row at goal'))));

    const histCard = h('section', { class: 'card', 'aria-label': 'History', style: { gap: 0 } },
      h('div', { class: 'card-head', style: { alignItems: 'baseline' } }, h('h2', null, 'History'), h('button', { class: 'btn sm ghost', onclick: () => editSheet(data, null, refresh) }, icon('plus', 16), 'Add a past fast')),
      data.history.length ? h('div', { class: 'list' }, ...data.history.slice(0, 30).map(x => h('button', { class: 'list-row linkish fast-row', type: 'button', onclick: () => editSheet(data, x, refresh) },
        h('div', { class: 'main' }, h('span', { class: 'title' }, shortDate(x.start_date)),
          h('span', { class: 'small muted' }, [`${timeOf(x.start_at)} to ${timeOf(x.end_at)}${x.date !== x.start_date ? ' next day' : ''}`,
            planLabel(x.plan, x.target_min), x.source === 'manual' ? 'added by hand' : x.source === 'schedule' ? 'scheduled' : null, x.note].filter(Boolean).join(' · '))),
        h('span', { class: 'fast-len' }, h('b', { class: 'num' }, hm(x.minutes)), h('span', { class: `tag ${x.met ? 'ok' : ''}` }, x.met ? 'Met' : 'Short')))))
        : h('p', { class: 'note' }, 'Your fasts show up here. Add earlier ones with Add a past fast.'));

    const planCard = h('a', { class: 'card linkish fast-plan', href: '#/food/fasting/settings', 'aria-label': 'Plan and schedule' },
      h('h2', null, 'Plan and schedule'),
      h('span', { class: 'small' }, h('b', null, 'Plan: '), planLabel(f.plan, f.custom_min)),
      h('span', { class: 'small' }, h('b', null, 'Schedule: '), f.schedule.on ? `${hmClock(f.schedule.start)} to ${hmClock(f.schedule.end)}, ${daysText(f.schedule.days)}${f.schedule.confirm ? ', asks first' : ''}` : 'Off'),
      h('span', { class: 'small' }, h('b', null, 'Notifications: '), [f.notify.goal ? 'at the goal' : null, f.notify.half ? 'halfway' : null, f.notify.close ? '30 min before the window closes' : null].filter(Boolean).join(', ') || 'off'));

    root.replaceChildren(
      pageHead('Food', 'Fasting', [h('a', { class: 'btn sm', href: '#/goals' }, icon('target', 18), 'Goals')]),
      h('div', { class: 'fast-layout' }, h('div', { class: 'stack' }, timerCard, histCard), h('div', { class: 'stack' }, weekCard, planCard)));
  };
  draw();
  const sk = q.get('start');
  if (sk && !data.current && data.settings.schedule.on) {
    const st = Math.floor(new Date(`${sk}T${data.settings.schedule.start}`).getTime() / 1000);
    history.replaceState(null, '', '#/food/fasting');
    if (st <= nowS()) startSheet(data, refresh, { start_at: st, sched_key: sk });
  }
}

function daysText(days) {
  if (days.length === 7) return 'every day';
  if (days.join() === '1,2,3,4,5') return 'weekdays';
  if (!days.length) return 'no days';
  const missing = [0, 1, 2, 3, 4, 5, 6].filter(d => !days.includes(d));
  if (missing.length === 1) return `every day but ${DOW_LONG[missing[0]]}`;
  return days.map(d => DOW_LONG[d].slice(0, 3)).join(', ');
}

/* ---------- plan, schedule, notifications ---------- */

async function renderSettings(root) {
  root.replaceChildren(loading());
  const data = await get('fasting');
  let f = data.settings;
  const save = async (patch, msg) => {
    try { const r = await post('settings', { fasting: patch }); f = r.settings.fasting; state.settings.fasting = f; markStale(); if (msg) toast(msg); draw(); }
    catch (e) { toast(e.message, 'error'); draw(); }
  };
  const sw = (label, on, sub, onchange) => h('label', { class: 'set-row-line' }, h('span', { class: 'main' }, h('span', { class: 'title' }, label), sub ? h('span', { class: 'small muted' }, sub) : null),
    h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: on, 'aria-label': label, onchange: (e) => onchange(e.target.checked) }));
  const draw = () => {
    const sc = f.schedule;
    const len = (() => { const [a, b] = sc.start.split(':').map(Number), [c, d] = sc.end.split(':').map(Number); let m = c * 60 + d - (a * 60 + b); if (m <= 0) m += 1440; return m; })();
    const startIn = h('input', { class: 'input', type: 'time', id: 'fx-s', value: sc.start, onchange: (e) => save({ schedule: { start: e.target.value } }) });
    const endIn = h('input', { class: 'input', type: 'time', id: 'fx-e', value: sc.end, onchange: (e) => save({ schedule: { end: e.target.value } }) });
    const ch = h('input', { class: 'input', type: 'number', id: 'fx-c', min: 1, max: 72, value: Math.round(f.custom_min / 60), onchange: (e) => save({ custom_min: Math.round(+e.target.value * 60) }) });
    root.replaceChildren(pageHead('Fasting', 'Plan and schedule'),
      h('div', { class: 'stack', style: { maxWidth: '720px' } },
        h('section', { class: 'card', 'aria-label': 'Usual plan' }, h('h2', null, 'Usual plan'),
          h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Plan' }, ...PLANS.map(([k, l]) => h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(f.plan === k), onclick: () => save({ plan: k }) }, l))),
          f.plan === 'custom' ? h('label', { class: 'field', for: 'fx-c', style: { maxWidth: '200px' } }, 'Custom length (hours)', ch) : null,
          h('p', { class: 'note small' }, 'Used when you tap Start. Scheduled fasts use the schedule’s own times.')),
        h('section', { class: 'card', 'aria-label': 'Schedule', style: { gap: '10px' } },
          sw('Scheduled fasts', sc.on, 'Starts and ends on its own at these times', (v) => save({ schedule: { on: v } }, v ? 'Schedule on' : 'Schedule off')),
          sc.on ? h('div', { class: 'grid-2' }, h('label', { class: 'field', for: 'fx-s' }, 'Fast starts', startIn), h('label', { class: 'field', for: 'fx-e' }, 'Fast ends', endIn)) : null,
          sc.on ? h('p', { style: { margin: 0, fontWeight: 500 } }, `${hm(len).replace(' 00', '')} fast; eating window ${hmClock(sc.end)} to ${hmClock(sc.start)}.`) : null,
          sc.on ? h('div', { class: 'fast-days', role: 'group', 'aria-label': 'Days the fast starts' }, ...DOW.map((d, i) => h('button', { type: 'button', 'aria-pressed': String(sc.days.includes(i)), 'aria-label': DOW_LONG[i],
            onclick: () => save({ schedule: { days: sc.days.includes(i) ? sc.days.filter(x => x !== i) : [...sc.days, i] } }) }, d))) : null,
          sc.on ? h('p', { class: 'note small' }, `Days are the evening the fast starts: ${daysText(sc.days)}.`) : null,
          sc.on ? sw('Ask before it starts', sc.confirm, 'A notification at the start time asks first instead', (v) => save({ schedule: { confirm: v } })) : null),
        h('section', { class: 'card', 'aria-label': 'Notifications', style: { gap: 0 } }, h('h2', null, 'Notifications'),
          sw('When I reach my goal', f.notify.goal, null, (v) => save({ notify: { goal: v } })),
          sw('Before my eating window closes', f.notify.close, '30 minutes before a scheduled fast starts', (v) => save({ notify: { close: v } })),
          sw('Halfway', f.notify.half, null, (v) => save({ notify: { half: v } })),
          h('p', { class: 'note small', style: { marginTop: '8px' } }, 'They use the same notifications as your other reminders, on devices where reminders are on (More > Reminders and sync).')),
        h('section', { class: 'card', 'aria-label': 'Elsewhere', style: { gap: 0 } }, h('h2', null, 'Elsewhere'),
          sw('Show on Today', f.show_today, null, (v) => save({ show_today: v })),
          sw('Offer to log my first meal when I end a fast', f.first_meal, null, (v) => save({ first_meal: v })),
          sw('Ask to end my fast when I log food', f.food_ends, 'Water, black coffee and plain tea don’t ask', (v) => save({ food_ends: v })),
          h('p', { class: 'note small', style: { marginTop: '8px' } }, 'Fasting doesn’t change your calorie targets. The Fasted day option in the food log (a whole day at 0 kcal) works on its own.'))));
  };
  draw();
}

/* ---------- Today ---------- */

/** The Today card: the ring while fasting, the eating window between fasts. Null when fasting isn't in use or is hidden. */
export function todayCard(brief, onChange) {
  if (!brief || !brief.show_today || !brief.used) return null;
  const cur = brief.current;
  const el = h('section', { class: 'card fast-today', 'aria-label': 'Fasting' });
  let t = null;
  const paint = () => {
    if (!el.isConnected && t) { clearInterval(t); return; }
    const now = nowS();
    if (cur) {
      const e = now - cur.start_at, goal = cur.target_min * 60;
      el.replaceChildren(
        h('a', { class: 'fast-today-row', href: '#/food/fasting' },
          ring(e / goal, 92, 9, e >= goal ? 'var(--green)' : 'var(--primary)', h('b', { class: 'num', style: { fontSize: '20px' } }, hm(e / 60).replace(' h ', ':'))),
          h('span', { class: 'main' }, h('span', { class: 'title' }, 'Fasting ', h('span', { class: 'tag' }, planLabel(cur.plan, cur.target_min))),
            h('span', { class: 'small' }, e >= goal ? `Goal met at ${timeOf(cur.goal_at)}, +${hm((e - goal) / 60)}` : `Goal at ${timeOf(cur.goal_at)}, in ${hm((goal - e) / 60)}`),
            h('span', { class: 'small muted' }, `Started ${timeOf(cur.start_at)} ${dayOf(cur.start_at)}${cur.source === 'schedule' ? ', on schedule' : ''}`))),
        h('div', { class: 'grid-2' },
          h('button', { class: 'btn primary', onclick: async () => {
            if (nowS() < cur.goal_at && !(await confirmSheet('End your fast early?', `You’re ${hm((cur.goal_at - nowS()) / 60)} short of your goal. It’s saved, marked short.`, 'End fast'))) return;
            try { await endFast(onChange); } catch (er) { toast(er.message, 'error'); }
          } }, 'End fast'),
          h('a', { class: 'btn', href: '#/food/fasting' }, 'Open')));
    } else {
      const next = brief.next, last = brief.last;
      const left = next ? next.start_at - now : null;
      el.replaceChildren(h('a', { class: 'fast-today-row', href: '#/food/fasting' },
        ring(next && left < 86400 ? 1 - left / 86400 : 0, 64, 7, 'var(--kcal)', icon('food', 22)),
        h('span', { class: 'main' }, h('span', { class: 'title' }, 'Eating window'),
          h('span', { class: 'small' }, next ? `Open until ${timeOf(next.start_at)}${dayOf(next.start_at) !== 'today' ? ` ${dayOf(next.start_at)}` : ''}, ${hm(left / 60)} left` : 'Open. Start a fast when you’re done eating.'),
          last ? h('span', { class: 'small muted' }, `Last fast: ${hm(last.minutes)}, ${last.met ? 'goal met' : 'short of the goal'}`) : null),
        h('span', { class: 'btn sm' }, 'Start')));
    }
  };
  paint();
  t = setInterval(paint, 30000);
  return el;
}
