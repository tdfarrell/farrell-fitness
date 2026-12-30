// Desktop extras: search everything (press / or Ctrl+K), keyboard shortcuts, side panels and the top bar.
import { h, icon, fmt0, todayISO, longDate, openSheet, toast, debounce } from './ui.js';
import { get, post } from './api.js';
import { state, markStale } from './store.js';
import { openQuickAddMenu } from './quickadd.js';

const SCREENS = [
  ['Today', '#/today', 'today'], ['Food diary', '#/food/diary', 'food'], ['Food overview', '#/food', 'food'], ['Meal plans', '#/plans', 'plans'], ['Nutrients', '#/food/nutrients', 'drop'], ['Deficit', '#/food/deficit', 'flame'], ['Deficit projection', '#/food/deficit/project', 'target'], ['Deficit and warnings', '#/food/deficit/settings', 'flame'], ['Fasting', '#/food/fasting', 'timer'], ['Fasting schedule', '#/food/fasting/settings', 'timer'],
  ['Training', '#/train', 'train'], ['Plan and schedule', '#/train/schedule', 'calendar'], ['Calendar', '#/train/calendar', 'calendar'], ['Training blocks', '#/train/blocks', 'train'], ['Records', '#/train/records', 'trophy'],
  ['Output', '#/train/output', 'pulse'], ['Training load', '#/train/load', 'pulse'], ['Muscles', '#/train/muscles', 'train'], ['Stretching', '#/train/stretch', 'stretch'],
  ['Goals and challenges', '#/goals', 'target'], ['Challenges', '#/goals/challenges', 'target'], ['Passes', '#/goals/passes', 'lock'], ['Milestones', '#/milestones', 'trophy'],
  ['Weekly review', '#/review', 'report'], ['Monthly review', '#/review/month', 'report'], ['Yearly review', '#/review/year', 'report'], ['Insights', '#/insights', 'bulb'],
  ['Check-ins', '#/progress', 'progress'], ['Diet phases', '#/phases', 'phases'], ['Weight', '#/weight', 'weight'], ['Measurements and photos', '#/body', 'ruler'],
  ['Health', '#/health', 'health'], ['Blood pressure', '#/health/bp', 'health'], ['Labs', '#/health/labs', 'health'], ['Lab trends', '#/health/lab', 'health'],
  ['Doctor visit summary', '#/health/doctor', 'report'], ['Meds', '#/health/meds', 'pill'], ['Habits', '#/habits', 'habits'], ['Journal', '#/journal', 'journal'],
  ['Settings', '#/settings', 'settings'], ['Reminders and sync', '#/settings/sync', 'bell'], ['Calendar sync (Google Calendar)', '#/settings/calendar', 'calendar'],
];
const ACTIONS = [
  ['Log food', 'Opens the diary', () => { location.hash = '#/food/diary'; }, 'F'],
  ['Log weight', 'Weight screen', () => { location.hash = '#/weight'; }, 'B'],
  ['Start a workout', 'Training', () => { location.hash = '#/train'; }, 'W'],
  ['Quick add', 'Food, weight, water, a reading…', () => openQuickAddMenu(), 'N'],
  ['New goal', 'A measurement with an end date', () => { location.hash = '#/goals/new/goal'; }],
  ['New challenge', 'An ongoing weekly target', () => { location.hash = '#/goals/new/challenge'; }],
  ['Copy yesterday\'s food', 'Adds everything from yesterday to today', async () => {
    const d = new Date(Date.now() - 86400000); const y = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const r = await post('diary/copy', { from: y, to: todayISO() }); markStale(); toast(r.copied ? `Copied ${r.copied} items` : 'Nothing logged yesterday');
    window.dispatchEvent(new Event('ff:changed'));
  }],
];
const KEYS = [['/', 'Search everything'], ['N', 'Quick add'], ['F', 'Log food'], ['W', 'Start a workout'], ['B', 'Log weight'], ['[ or ]', 'Previous or next day'],
  ['G then T', 'Go to Today'], ['G then D', 'Go to the diary'], ['G then G', 'Go to goals and challenges'], ['G then R', 'Go to reviews'], ['G then C', 'Go to the calendar'], ['?', 'All shortcuts']];

export function applyDesktopPrefs() {
  const d = state.settings?.desktop || {};
  document.body.classList.toggle('side-panels', d.side_panels !== false);
  document.body.classList.toggle('compact', !!d.compact);
  const el = document.getElementById('top-date');
  if (el) el.textContent = longDate(todayISO());
}

const typing = (e) => {
  const t = e.target;
  return t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
};

export function initDesktop() {
  document.addEventListener('click', (e) => { if (e.target.closest?.('[data-search]') && state.user) openSearch(); });
  let gAt = 0;
  document.addEventListener('keydown', (e) => {
    if (!state.user || state.settings?.desktop?.shortcuts === false) return;
    if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); openSearch(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e) || document.querySelector('.scrim')) return;
    const k = e.key;
    if (Date.now() - gAt < 1200) {
      gAt = 0;
      const go = { t: '#/today', d: '#/food/diary', g: '#/goals', r: '#/review', p: '#/train/schedule', c: '#/train/calendar', w: '#/weight', h: '#/health', s: '#/settings' }[k.toLowerCase()];
      if (go) { e.preventDefault(); location.hash = go; }
      return;
    }
    if (k === '/') { e.preventDefault(); openSearch(); }
    else if (k === 'g' || k === 'G') gAt = Date.now();
    else if (k === 'n' || k === 'N') { e.preventDefault(); openQuickAddMenu(); }
    else if (k === 'f' || k === 'F') location.hash = '#/food/diary';
    else if (k === 'w' || k === 'W') location.hash = '#/train';
    else if (k === 'b' || k === 'B') location.hash = '#/weight';
    else if (k === '?') openShortcuts();
    else if (k === '[' || k === ']') {
      const btn = document.querySelector(k === '[' ? '#view [aria-label^="Previous"]' : '#view [aria-label^="Next"]');
      if (btn && btn.getAttribute('aria-disabled') !== 'true') btn.click();
    }
  });
}

export function openShortcuts() {
  openSheet({ title: 'Keyboard shortcuts', body: h('div', { class: 'list' }, KEYS.map(([k, d]) => h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', null, d)),
    h('span', { class: 'kbds' }, k.split(' ').map(x => (['then', 'or'].includes(x) ? h('span', { class: 'tiny muted' }, ` ${x} `) : h('kbd', null, x)))))) )});
}

let exCache = null, foodCache = null;
export function openSearch() {
  if (document.querySelector('.palette')) return;
  const input = h('input', { class: 'pal-input', placeholder: 'Search foods, exercises, screens and actions', 'aria-label': 'Search', autocomplete: 'off' });
  const list = h('div', { class: 'pal-list', role: 'listbox', 'aria-label': 'Results' });
  let items = [], sel = 0, seq = 0;
  const close = () => { scrim.remove(); document.removeEventListener('keydown', onKey, true); };
  const choose = async (it) => { if (!it) return; close(); await it.run(); };
  const draw = () => {
    list.replaceChildren();
    let lastGroup = null;
    items.forEach((it, i) => {
      if (it.group !== lastGroup) { list.append(h('span', { class: 'pal-group' }, it.group)); lastGroup = it.group; }
      list.append(h('button', { class: 'pal-item' + (i === sel ? ' sel' : ''), role: 'option', 'aria-selected': String(i === sel), type: 'button', onmouseenter: () => { sel = i; mark(); }, onclick: () => choose(it) },
        h('span', { class: 'pal-ic', 'aria-hidden': 'true' }, icon(it.icon || 'right', 16)), h('span', { class: 'pal-main' }, h('b', null, it.title), it.sub ? h('span', null, it.sub) : null),
        it.hint ? h('span', { class: 'pal-hint' }, it.hint) : null));
    });
    if (!items.length) list.append(h('p', { class: 'note', style: { padding: '12px' } }, input.value.trim() ? 'Nothing matches.' : 'Type to search.'));
  };
  const mark = () => list.querySelectorAll('.pal-item').forEach((b, i) => { b.classList.toggle('sel', i === sel); b.setAttribute('aria-selected', String(i === sel)); if (i === sel) b.scrollIntoView({ block: 'nearest' }); });
  const has = (s, q) => s.toLowerCase().includes(q);
  const update = async () => {
    const q = input.value.trim().toLowerCase();
    const my = ++seq;
    const base = [];
    const scr = SCREENS.filter(([t]) => !q || has(t, q)).slice(0, q ? 6 : 8).map(([t, href, ic]) => ({ group: 'Screens', title: t, icon: ic, run: () => { location.hash = href; } }));
    const act = ACTIONS.filter(([t, d]) => !q || has(t, q) || has(d, q)).slice(0, 4).map(([t, d, run, key]) => ({ group: 'Actions', title: t, sub: d, icon: 'spark', hint: key, run }));
    if (q.length >= 2) {
      try {
        exCache ||= (await get('exercises')).exercises;
        foodCache ||= (await get('foods/mine', { sort: 'recent' })).foods;
      } catch {}
      if (my !== seq) return;
      const foods = (foodCache || []).filter(f => has(f.name, q) || (f.brand && has(f.brand, q))).slice(0, 4).map(f => ({ group: 'Foods', title: f.name, sub: `${fmt0(f.kcal)} kcal per 100 g${f.use_count ? ` · logged ${f.use_count} times` : ''}`, icon: 'food', hint: 'Add', run: () => addFood(f) }));
      const exs = (exCache || []).filter(x => has(x.name, q)).slice(0, 4).map(x => ({ group: 'Exercises', title: x.name, sub: [x.muscle, x.equipment].filter(Boolean).join(', ') || 'Exercise', icon: 'train', run: () => { location.hash = `#/train/exercise/${x.id}`; } }));
      base.push(...foods, ...exs);
      if (!foods.length) base.push({ group: 'Foods', title: `Search the food database for "${input.value.trim()}"`, icon: 'search', run: () => { location.hash = '#/food/diary'; } });
    }
    items = [...base, ...act, ...scr];
    sel = 0; draw();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[sel]); }
  };
  input.addEventListener('input', debounce(update, 120));
  const pal = h('div', { class: 'palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Search everything' },
    h('label', { class: 'pal-head' }, icon('search', 20), input, h('kbd', null, 'Esc')), list,
    h('div', { class: 'pal-foot' }, h('span', null, h('kbd', null, '↑'), h('kbd', null, '↓'), ' move'), h('span', null, h('kbd', null, '↵'), ' choose'), h('span', { style: { marginLeft: 'auto' } }, h('kbd', null, '?'), ' all shortcuts')));
  const scrim = h('div', { class: 'pal-scrim', onclick: (e) => { if (e.target === scrim) close(); } }, pal);
  document.body.append(scrim);
  document.addEventListener('keydown', onKey, true);
  update();
  setTimeout(() => input.focus(), 20);
}

/** A food from search: amount, then it goes into the meal you'd usually be eating now. */
async function addFood(f) {
  const { amountEditor } = await import('./views/food.js');
  const { guessMeal } = await import('./views/today.js');
  const meal = guessMeal(state.settings);
  const sh = openSheet({ title: `Add to ${meal.toLowerCase()}`, body: h('div', { class: 'stack' }, h('b', null, f.name),
    amountEditor(f, { submitLabel: 'Add', onSubmit: async (amt) => {
      try { await post('diary/add', { date: todayISO(), meal, food: f, ...amt }); sh.close(); markStale(); toast(`Added to ${meal.toLowerCase()}`); window.dispatchEvent(new Event('ff:changed')); }
      catch (e) { toast(e.message, 'error'); }
    } })) });
}
