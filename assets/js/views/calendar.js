// Training > Calendar: a month or a week of planned and logged sessions. Tap a day to see it; tap a session to
// start, move or skip it. On a wide screen with a mouse, drag a session to another day to move just that one.
import { h, icon, todayISO, shortDate, longDate, openSheet, toast, fmt0 } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, markStale } from '../store.js';
import { pageHead, loading } from '../components.js';
import { addDays } from '../tdee.js';
import { weekStart, targetsOn } from '../stats.js';
import { startHref, skipOcc, editSchedule, clock, repeatText, KIND_LABEL } from './schedule.js';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PHASE = { build: 'Build', peak: 'Peak', deload: 'Deload' };
const STATE_LABEL = { done: 'Done', planned: 'Planned', skipped: 'Skipped', moved: 'Moved', missed: 'Not logged' };
const VIEW_KEY = 'ff_cal_view';

const monthTitle = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const dayNum = (iso) => +iso.slice(8);
const monthDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function readQuery() {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  let view = q.get('view');
  if (view !== 'week' && view !== 'month') { try { view = localStorage.getItem(VIEW_KEY); } catch { view = null; } }
  const d = /^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '') ? q.get('d') : todayISO();
  return { view: view === 'week' ? 'week' : 'month', d };
}

/** The dates a view shows: a month runs Monday before the 1st to Sunday after the last day. */
function rangeOf(view, d) {
  if (view === 'week') { const f = weekStart(d); return [f, addDays(f, 6)]; }
  const first = d.slice(0, 8) + '01';
  const lastDay = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).toISOString().slice(0, 10);
  return [weekStart(first), addDays(weekStart(lastDay), 6)];
}

/** Everything on each day, planned and logged, in time order. */
function itemsByDay(data, today) {
  const by = {};
  const put = (d, it) => (by[d] ||= []).push(it);
  for (const o of data.occurrences) {
    const st = o.done ? 'done' : o.skipped ? 'skipped' : o.moved_from ? 'moved' : o.date < today ? 'missed' : 'planned';
    put(o.date, { o, kind: o.kind, date: o.date, time: o.time, title: o.title, detail: o.detail, st, min: o.logged?.min ?? null, logId: o.logged?.id ?? null });
  }
  for (const l of data.logged || []) put(l.date, { o: null, kind: l.kind, date: l.date, time: l.time, title: l.title, detail: null, st: 'done', min: l.min, logId: l.id });
  for (const d in by) by[d].sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  return by;
}

function blockOn(blocks, d) { return (blocks || []).find(b => d >= b.date && d <= b.end) || null; }
const blockText = (b) => (b.phase === 'deload' ? 'Deload week' : `Block week ${b.week}: ${PHASE[b.phase] || b.phase}`);

const logHref = (it) => (it.kind === 'strength' && it.logId ? `#/train/${it.logId}` : it.kind === 'cardio' && it.logId ? `#/train/cardio/${it.logId}` : null);

export async function render(root) {
  root.replaceChildren(loading());
  await loadSummary();
  const today = todayISO();
  let { view, d: sel } = readQuery();
  const [from, to] = rangeOf(view, sel);
  const [data, rt, st] = await Promise.all([get('schedule', { from, to, calendar: 1 }), get('routines'), get('stretch')]);
  const by = itemsByDay(data, today);
  const rowOf = (id) => data.schedule.find(s => s.id === id);
  const go = (patch) => {
    const n = { view, d: sel, ...patch };
    try { localStorage.setItem(VIEW_KEY, n.view); } catch { /* private mode */ }
    location.hash = `#/train/calendar?view=${n.view}&d=${n.d}`;
  };
  const refresh = () => { markStale(); render(root); };
  const ctx = { routines: rt.routines, stretch: st.routines, onDone: refresh };
  const wide = matchMedia('(min-width: 1024px)').matches;
  const canDrag = wide && matchMedia('(pointer: fine)').matches;

  async function moveTo(o, date, time) {
    await post('schedule/exception', { id: o.schedule_id, date: o.moved_from || o.date, action: 'move', to_date: date, to_time: time ?? o.time ?? '' });
    toast(`Moved ${o.title} to ${shortDate(date)}`, '', { label: 'Undo', run: async () => { await post('schedule/exception', { id: o.schedule_id, date: o.moved_from || o.date, action: o.moved_from ? 'move' : 'restore', to_date: o.date, to_time: o.time || '' }); refresh(); } });
    refresh();
  }
  async function restore(o) {
    await post('schedule/exception', { id: o.schedule_id, date: o.moved_from || o.date, action: 'restore' });
    toast(`${o.title} is back on ${shortDate(o.moved_from || o.date)}`); refresh();
  }

  /** The line under a session's name: its detail, how long it took, a move, or how often it repeats. */
  const subText = (it) => {
    const s = it.o ? rowOf(it.o.schedule_id) : null;
    return [it.st === 'done' ? (it.min ? `Done, ${it.min} min` : 'Done') : it.o?.duration_min ? `${it.o.duration_min} min` : null, it.detail, it.o?.moved_from ? `Moved from ${shortDate(it.o.moved_from).split(', ')[1]}` : null].filter(Boolean).join(', ')
      || (s ? repeatText(s) : 'Logged');
  };

  /* ---- one session: start, move, skip, edit ---- */
  function sessionSheet(it) {
    const o = it.o;
    const s = o ? rowOf(o.schedule_id) : null;
    const b = blockOn(data.blocks, it.date);
    const open = o && !o.done && !o.skipped && o.date >= today;
    const when = [longDate(it.date), it.time ? clock(it.time) : null, it.st !== 'done' && o?.duration_min ? `${o.duration_min} min` : null, s ? (s.repeat === 'once' ? 'once' : repeatText(s).replace(/^E/, 'e')) : null].filter(Boolean).join(' · ');
    const extra = [it.detail, it.kind === 'strength' && b ? `${blockText(b)}${b.weight_pct ? `, weights ${b.weight_pct > 0 ? '+' : ''}${b.weight_pct}%` : ''}` : null,
      o?.moved_from ? `Moved from ${shortDate(o.moved_from)}` : null, it.st === 'done' && it.min ? `Done, ${it.min} min` : it.st === 'done' ? 'Done' : null,
      open && o.remind_min != null ? `Reminder ${o.remind_min ? `${o.remind_min} min before` : 'at the start time'}` : null].filter(Boolean).join('. ');
    const sh = openSheet({ title: it.title, body: (api) => {
      const timeIn = h('input', { type: 'time', class: 'input', id: 'tc-mv-time', value: it.time || '' });
      const dateIn = h('input', { type: 'date', class: 'input', id: 'tc-mv-date', min: today, hidden: true, onchange: () => { if (dateIn.value) { sh.close(); moveTo(o, dateIn.value, timeIn.value); } } });
      const base = o && o.date > today ? o.date : today;
      const choices = [1, 2, 3].map(n => addDays(base, n));
      api.body.append(h('div', { class: 'stack' },
        h('p', { class: 'small', style: { margin: 0, fontWeight: 600 } }, when),
        extra ? h('p', { class: 'small muted', style: { margin: 0 } }, extra) : null,
        open ? h('a', { class: 'btn primary block', href: startHref(o), onclick: () => sh.close() }, icon('train', 18), o.date === today ? 'Start now' : 'Start it now') : null,
        logHref(it) ? h('a', { class: 'btn block', href: logHref(it), onclick: () => sh.close() }, 'Open what you logged') : null,
        open ? h('div', { class: 'stack', style: { gap: '10px', borderTop: '1px solid var(--line)', paddingTop: '14px' } },
          h('p', { style: { margin: 0, fontWeight: 600 } }, 'Move just this one'),
          h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '8px' } },
            ...choices.map(x => h('button', { class: 'chip-btn', type: 'button', onclick: () => { sh.close(); moveTo(o, x, timeIn.value); } }, shortDate(x).split(',')[0] + ' ' + dayNum(x))),
            h('button', { class: 'chip-btn', type: 'button', onclick: () => { dateIn.hidden = false; dateIn.showPicker?.(); dateIn.focus(); } }, 'Pick a day')),
          dateIn,
          h('label', { class: 'field', for: 'tc-mv-time' }, 'Time', timeIn),
          h('button', { class: 'btn sm ghost', type: 'button', style: { alignSelf: 'flex-start' }, onclick: () => { if (timeIn.value && timeIn.value !== it.time) { sh.close(); moveTo(o, o.date, timeIn.value); } } }, 'Change the time only')) : null,
        o ? h('div', { class: 'grid-2' },
          o.skipped ? h('button', { class: 'btn', onclick: () => { sh.close(); restore(o); } }, 'Put it back')
            : o.moved_from && !o.done ? h('button', { class: 'btn', onclick: () => { sh.close(); restore(o); } }, 'Undo the move')
            : open ? h('button', { class: 'btn', onclick: () => { sh.close(); skipOcc(o, refresh); } }, 'Skip this one') : h('span'),
          s ? h('button', { class: 'btn', onclick: () => { sh.close(); editSchedule(s, ctx, o); } }, 'Edit the plan') : h('span')) : null,
        open ? h('p', { class: 'note small' }, 'Moving or skipping changes this day only. Challenges and lifting-day food targets follow.') : null));
    } });
  }

  /* ---- a session as a chip (month), a bar on phones ---- */
  const chip = (it) => {
    const el = h('button', { type: 'button', class: `tc-ev k-${it.kind} s-${it.st}`, title: `${it.time ? clock(it.time) + ' ' : ''}${it.title}, ${STATE_LABEL[it.st].toLowerCase()}`,
      onclick: (e) => { e.stopPropagation(); sessionSheet(it); } },
      h('span', null, it.time ? h('b', null, clock(it.time) + ' ') : null, it.title));
    if (canDrag && it.o && !it.o.done && !it.o.skipped && it.date >= today) {
      el.draggable = true;
      el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', JSON.stringify([it.o.schedule_id, it.o.moved_from || it.o.date])); e.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
    }
    return el;
  };
  const findOcc = ([id, orig]) => data.occurrences.find(o => o.schedule_id === id && (o.moved_from || o.date) === orig);

  /* ---- the day panel ---- */
  const panel = h('section', { class: 'card tc-day', 'aria-live': 'polite' });
  function drawPanel() {
    const items = by[sel] || [];
    const b = blockOn(data.blocks, sel);
    const dt = state.settings.day_targets;
    let food = null;
    if (dt?.on && state.summary && state.targets) {
      const t = targetsOn(sel, { checkins: state.summary.checkins, settings: state.settings, current: state.targets });
      if (t?.dayType) food = `${t.dayType === 'lift' ? 'Lifting day' : 'Rest day'}: ${fmt0(t.kcal)} kcal, ${fmt0(t.carbs)} g carbs`;
    }
    panel.replaceChildren(...[
      h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, sel === today ? `Today, ${monthDay(sel)}` : shortDate(sel)),
        b && items.some(i => i.kind === 'strength') ? h('span', { class: 'badge warm' }, blockText(b)) : null),
      items.length ? h('div', { class: 'list' }, ...items.map(it => {
        const o = it.o, open = o && !o.done && !o.skipped && o.date >= today;
        return h('div', { class: 'tc-item' },
          h('button', { class: 'tc-item-main', type: 'button', onclick: () => sessionSheet(it) },
            h('span', { class: `tc-time k-${it.kind}` }, h('b', null, it.time ? clock(it.time) : 'Any time'), h('span', { class: 'tiny muted' }, KIND_LABEL[it.kind])),
            h('span', { class: 'main' }, h('span', { class: 'title' + (it.st === 'skipped' ? ' struck' : '') }, it.title),
              h('span', { class: 'small muted' }, subText(it))),
            h('span', { class: `badge st-${it.st}` }, STATE_LABEL[it.st])),
          open ? h('div', { class: 'row tc-acts' },
            h('a', { class: 'btn sm primary', href: startHref(o) }, 'Start'),
            h('button', { class: 'btn sm', onclick: () => sessionSheet(it) }, 'Move'),
            h('button', { class: 'btn sm', onclick: () => skipOcc(o, refresh) }, 'Skip')) : null,
          o?.skipped ? h('div', { class: 'row tc-acts' }, h('button', { class: 'btn sm', onclick: () => restore(o) }, 'Put it back')) : null);
      }))
        : h('p', { class: 'note' }, sel < today ? 'Nothing logged.' : 'Nothing planned. A rest day.'),
      food ? h('p', { class: 'small muted', style: { margin: 0 } }, h('b', null, 'Food that day: '), food) : null,
      sel >= today ? h('button', { class: 'btn sm ghost', style: { alignSelf: 'flex-start' }, onclick: () => editSchedule(null, ctx, null, newSession(sel)) }, icon('plus', 16), 'Schedule a session this day') : null,
    ].filter(Boolean));
  }
  const newSession = (d) => {
    const wd = new Date(d + 'T12:00:00').getDay();
    return { repeat: 'once', weekdays: [wd], start_date: d };
  };

  /* ---- month ---- */
  function monthView() {
    const month = sel.slice(0, 7);
    const cells = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const items = by[d] || [];
      const cell = h('div', { class: 'tc-cell' + (d.slice(0, 7) !== month ? ' out' : '') + (d === today ? ' today' : '') + (d === sel ? ' sel' : ''),
        role: 'gridcell', 'aria-selected': String(d === sel), tabindex: d === sel ? '0' : '-1', 'data-date': d,
        'aria-label': `${shortDate(d)}${items.length ? `, ${plural(items.length, 'session')}` : ''}`,
        onclick: () => select(d), onkeydown: (e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
          if (step) { e.preventDefault(); const n = addDays(d, step); if (n >= from && n <= to) { select(n); grid.querySelector(`[data-date="${n}"]`)?.focus(); } }
          if (e.key === 'Enter' && items[0]) sessionSheet(items[0]);
        } },
        h('span', { class: 'tc-num' }, dayNum(d)),
        h('div', { class: 'tc-evs' }, ...items.map(chip)));
      if (canDrag) {
        cell.addEventListener('dragover', (e) => { if (d >= today) { e.preventDefault(); cell.classList.add('drop'); } });
        cell.addEventListener('dragleave', () => cell.classList.remove('drop'));
        cell.addEventListener('drop', (e) => {
          e.preventDefault(); cell.classList.remove('drop');
          let key; try { key = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
          const o = findOcc(key);
          if (o && o.date !== d) moveTo(o, d, o.time);
        });
      }
      cells.push(cell);
    }
    const grid = h('div', { class: 'tc-grid', role: 'grid', 'aria-label': monthTitle(sel) }, ...DOW.map(x => h('span', { class: 'tc-dow', role: 'columnheader' }, x)), ...cells);
    const prevM = new Date(Date.UTC(+sel.slice(0, 4), +sel.slice(5, 7) - 2, 1)).toISOString().slice(0, 10);
    const nextM = new Date(Date.UTC(+sel.slice(0, 4), +sel.slice(5, 7), 1)).toISOString().slice(0, 10);
    return h('section', { class: 'card tc-month' },
      nav(monthTitle(sel), () => go({ d: prevM }), () => go({ d: nextM }), 'month'),
      grid, legend(),
      canDrag ? h('p', { class: 'small muted', style: { margin: 0 } }, 'Drag a session to another day to move just that one.') : h('p', { class: 'small muted desk-hide', style: { margin: 0 } }, 'Tap a day to see it. Tap a session to start, move or skip it.'));
  }
  function select(d) {
    sel = d;
    history.replaceState(null, '', `#/train/calendar?view=${view}&d=${d}`);
    root.querySelectorAll('.tc-cell').forEach(c => { const on = c.dataset.date === d; c.classList.toggle('sel', on); c.setAttribute('aria-selected', String(on)); c.tabIndex = on ? 0 : -1; });
    drawPanel();
  }

  const nav = (title, prev, next, unit) => h('div', { class: 'tc-nav' },
    h('button', { class: 'icon-btn bordered', 'aria-label': `Previous ${unit}`, onclick: prev }, icon('left', 20)),
    h('h2', null, title),
    h('button', { class: 'icon-btn bordered', 'aria-label': `Next ${unit}`, onclick: next }, icon('right', 20)),
    !(today >= from && today <= to) ? h('button', { class: 'btn sm', onclick: () => go({ d: today }) }, 'Today') : null);
  const legend = () => h('div', { class: 'tc-legend', 'aria-hidden': 'true' },
    ...[['k-strength s-done', 'Strength'], ['k-cardio s-done', 'Cardio'], ['k-stretch s-done', 'Stretching'], ['k-strength s-planned', 'Planned'], ['k-strength s-skipped', 'Skipped'], ['k-strength s-moved', 'Moved']]
      .map(([c, l]) => h('span', null, h('i', { class: `tc-key ${c}` }), l)));

  /* ---- week ---- */
  function weekView() {
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const all = days.flatMap(d => by[d] || []).filter(i => i.st !== 'skipped');
    const n = (k) => all.filter(i => i.kind === k).length;
    const title = from.slice(0, 7) === to.slice(0, 7) ? `${monthDay(from)} to ${dayNum(to)}` : `${monthDay(from)} to ${monthDay(to)}`;
    const b = blockOn(data.blocks, from);
    return h('section', { class: 'card tc-week', style: { gap: '12px' } },
      nav(title, () => go({ d: addDays(from, -7) }), () => go({ d: addDays(from, 7) }), 'week'),
      h('div', { class: 'tc-week-stats' }, ...[['strength', 'Lifting'], ['cardio', 'Cardio'], ['stretch', 'Stretching']].map(([k, l]) => h('span', null, h('b', null, n(k)), h('span', { class: 'tiny muted' }, l))),
        b ? h('span', { class: 'badge warm', style: { alignSelf: 'center', marginLeft: 'auto' } }, blockText(b)) : null),
      h('div', { class: 'list' }, ...days.map(d => {
        const items = by[d] || [];
        return h('div', { class: 'tc-wday' + (d === today ? ' today' : '') },
          h('div', { class: 'tc-wday-head' }, h('b', null, d === today ? `Today, ${monthDay(d)}` : shortDate(d)), items.length ? null : h('span', { class: 'small muted' }, d < today ? 'Nothing logged' : 'Rest day')),
          ...items.map(it => h('button', { class: 'tc-item-main', type: 'button', onclick: () => sessionSheet(it) },
            h('span', { class: `tc-time k-${it.kind}` }, h('b', null, it.time ? clock(it.time) : 'Any time'), h('span', { class: 'tiny muted' }, KIND_LABEL[it.kind])),
            h('span', { class: 'main' }, h('span', { class: 'title' + (it.st === 'skipped' ? ' struck' : '') }, it.title),
              h('span', { class: 'small muted' }, subText(it))),
            h('span', { class: `badge st-${it.st}` }, STATE_LABEL[it.st]))));
      })));
  }

  const syncCard = h('a', { class: 'card linkish tc-sync', href: '#/settings/calendar', style: { textDecoration: 'none', color: 'inherit' } },
    h('span', { class: 'journal-ic', 'aria-hidden': 'true' }, icon('calendar')),
    h('span', { class: 'main' }, h('span', { class: 'title' }, 'Google Calendar sync'),
      h('span', { class: 'small muted' }, 'A private link Google, Apple or Outlook can subscribe to. They refresh it every few hours.')),
    icon('right', 18));

  const tabs = h('div', { class: 'segmented big', role: 'tablist', 'aria-label': 'Calendar view' },
    ...[['month', 'Month'], ['week', 'Week']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(view === k), onclick: () => go({ view: k }) }, l)));

  drawPanel();
  root.replaceChildren(
    pageHead('Training', 'Calendar', [h('a', { class: 'btn sm', href: '#/train/schedule' }, 'Plan'),
      h('button', { class: 'btn sm primary', onclick: () => editSchedule(null, ctx, null, newSession(sel >= today ? sel : today)) }, icon('plus', 18), 'Add')]),
    h('div', { class: 'tc-layout' + (view === 'week' ? ' week' : '') },
      h('div', { class: 'stack tc-main' }, tabs, view === 'week' ? weekView() : monthView()),
      h('div', { class: 'stack tc-side' }, view === 'month' ? panel : null, syncCard)));
}
