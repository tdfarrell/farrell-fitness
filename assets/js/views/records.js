// Train > Records: the best of every kind, from lifts to bands, holds, sleds, jumps, rounds and runs.
// Best lists them; Trends shows how each has moved over a range, and each record opens to its own page
// (#/train/records/<key>) with a chart, the other measures worth seeing for it, and every record you set.
import { h, shortDate, fmt0, fmt1 } from '../ui.js';
import { get } from '../api.js';
import { loadSummary, liftDisplay, wUnit, trendKgOn, imperial, toDisplayW } from '../store.js';
import { pageHead, loading } from '../components.js';
import { chart, dateTicks } from '../charts.js';
import { fmtHold } from '../hold.js';
import { toHeight, heightUnit } from '../exmodel.js';
import { weekStart } from '../stats.js';
import { addDays } from '../tdee.js';
import { fmtDist, fmtPace, fmtDur, distUnit, SETTING_NAME } from './cardio.js';

let filter = 'All';
const RANGES = [['1m', '1 month', 30], ['3m', '3 months', 91], ['6m', '6 months', 182], ['1y', '1 year', 365], ['all', 'All time', null]];
const MI = 1609.344;
const SPEED = new Set(['Bike']);
const pref = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const rangeOf = () => RANGES.find(r => r[0] === pref('ff_rec_range', '3m')) || RANGES[1];
const fromOf = (range) => (range[2] ? addDays(new Date().toISOString().slice(0, 10), -range[2]) : '0000-00-00');

/** A record's value in your units. Exported for tests. */
export function recordValue(v) {
  switch (v.kind) {
    case 'kg': return `${liftDisplay(v.v)} ${wUnit()}${v.per_hand ? ' each' : ''}`;
    case 'reps': return `${v.v} rep${v.v === 1 ? '' : 's'}${v.added_kg ? ` at +${liftDisplay(v.added_kg)} ${wUnit()}` : ''}${v.kg ? ` at ${liftDisplay(v.kg)} ${wUnit()}` : ''}${v.equipment ? `, ${v.equipment.toLowerCase()}` : ''}`;
    case 'band': return v.v;
    case 'time': return `${fmtHold(v.v)}${v.kg ? ` at ${liftDisplay(v.kg)} ${wUnit()}` : ''}`;
    case 'height': return `${toHeight(v.v)} ${heightUnit()}`;
    case 'distance_m': return `${(Math.round(v.v * 100) / 100)} m`;
    case 'distance': return fmtDist(v.v);
    case 'pace': return fmtPace(v.activity, 1000, v.v) || '-';
    case 'split500': return `${fmtHold(Math.floor(v.v))}.${Math.round((v.v % 1) * 10)}`;
    case 'calmin': return `${v.v} cal/min`;
    case 'kcal': return `${Math.round(v.v)} cal`;
    case 'level': return `Level ${v.v}`;
    case 'count': return `${v.v} round${v.v === 1 ? '' : 's'}`;
    default: return String(v.v);
  }
}

/** One chart number as text. Bands come through as their weight. */
export function numText(kind, n, activity) {
  if (n == null) return '-';
  switch (kind) {
    case 'band': return `about ${liftDisplay(n)} ${wUnit()}`;
    case 'reps': return `${fmt0(n)} rep${n === 1 ? '' : 's'}`;
    case 'minutes': return `${fmt0(n)} min`;
    case 'pace': return fmtPace(activity, 1000, n) || '-';
    default: return recordValue({ kind, v: n, activity });
  }
}

/** How much better b is than a (b newer), as text, or null when it isn't better. Exported for tests. */
export function gainText(kind, a, b, lower, activity) {
  if (a == null || b == null) return null;
  const d = lower ? a - b : b - a;
  if (!(d > 1e-9)) return null;
  switch (kind) {
    case 'kg': case 'band': return `${lower ? '−' : '+'}${liftDisplay(d)} ${wUnit()}`;
    case 'reps': return `+${fmt0(d)} rep${Math.round(d) === 1 ? '' : 's'}`;
    case 'count': return `+${fmt0(d)} round${Math.round(d) === 1 ? '' : 's'}`;
    case 'minutes': return `+${fmt0(d)} min`;
    case 'time': return lower ? `${fmtHold(Math.round(d))} faster` : `+${fmtHold(Math.round(d))}`;
    case 'distance': return `+${fmtDist(d)}`;
    case 'pace': {
      if (SPEED.has(activity)) { const sp = (s) => (imperial() ? 3600 / (s * MI / 1000) : 3600 / s); return `+${fmt1(sp(b) - sp(a))} ${imperial() ? 'mph' : 'km/h'}`; }
      const per = Math.round(d * (imperial() ? MI / 1000 : 1));
      return `${Math.floor(per / 60)}:${String(per % 60).padStart(2, '0')} faster per ${distUnit()}`;
    }
    case 'split500': return `${fmt1(d)} s faster`;
    case 'height': return `+${toHeight(d)} ${heightUnit()}`;
    default: return `${lower ? '−' : '+'}${fmt1(d).replace('.0', '')}`;
  }
}

/** Points [[date, n, setting]] grouped as the measure asks: each session, the best of each week, or each week's total. */
export function aggregate(points, agg, lower) {
  if (agg === 'session') return points;
  const by = new Map();
  for (const [d, n, s] of points) {
    const w = weekStart(d);
    const cur = by.get(w);
    if (!cur) by.set(w, [w, n, s]);
    else if (agg === 'week_sum') cur[1] += n;
    else if (lower ? n < cur[1] : n > cur[1]) cur[1] = n;
  }
  return [...by.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/** Indexes of points that set a new best, counting everything before them (all time). */
export function recordIdx(points, lower) {
  let best = null;
  const out = new Set();
  points.forEach(([, n], i) => { if (best == null || (lower ? n < best : n > best)) { if (best != null || i === 0) out.add(i); best = n; } });
  return out;
}

const bestOf = (pts, lower) => (pts.length ? pts.reduce((b, p) => (b == null || (lower ? p[1] < b : p[1] > b) ? p[1] : b), null) : null);

/** Range summary for a measure: the points in range, which of them were records, the best now, and the gain over the range. */
function summarize(points, lower, from, kind, activity) {
  const idx = recordIdx(points, lower);
  const inRange = [], prs = [];
  points.forEach((p, i) => { if (p[0] >= from) { inRange.push(p); prs.push(idx.has(i)); } });
  const before = bestOf(points.filter(p => p[0] < from), lower);
  const now = bestOf(points, lower);
  const base = before ?? inRange[0]?.[1] ?? null;
  return { inRange, prs, now, gain: inRange.length > 1 || before != null ? gainText(kind, base, now, lower, activity) : null, records: [...idx].map(i => points[i]) };
}

/** Plot value: pace as time per mile or km, faster higher (drawn negative); speed for bikes. */
function plotVal(kind, n, activity) {
  if (kind === 'pace') return SPEED.has(activity) ? (imperial() ? 3600 / (n * MI / 1000) : 3600 / n) : -(n * (imperial() ? MI / 1000 : 1));
  if (kind === 'kg' || kind === 'band') return toDisplayW(n);
  if (kind === 'distance') return n / (imperial() ? MI : 1000);
  return n;
}
function plotFmt(kind, activity) {
  if (kind === 'pace' && !SPEED.has(activity)) return (v) => { const s = Math.round(-v); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  if (kind === 'time') return (v) => fmtHold(Math.round(v));
  return (v) => (Math.abs(v) >= 1000 ? `${fmt0(v / 1000)}k` : fmt1(v).replace('.0', ''));
}

const sinceText = (range) => (range[2] ? `in ${range[1]}` : 'all time');
const COLOR = (r) => (r.key?.startsWith('c:') ? 'var(--kcal)' : 'var(--primary)');

function spark(sm, kind, activity, color, big = false) {
  const vals = sm.inRange.map(p => plotVal(kind, p[1], activity));
  if (vals.length < 2) return h('span', { class: 'rec-spark empty small muted' }, vals.length ? 'One session' : 'No sessions');
  return h('span', { class: 'rec-spark' }, chart({ w: big ? 300 : 140, h: big ? 60 : 46, n: vals.length, compact: true, lines: [{ values: vals, color, width: 2.2, endDot: true }],
    dots: [{ values: vals.map((v, i) => (sm.prs[i] ? v : null)), color: 'var(--kcal)', r: 3.2 }], label: '' }));
}

/** The records that improved most over the last `days`, for the Progress summary: [{ r, gain }]. Exported. */
export function topGains(records, n = 3, days = 91) {
  const from = addDays(new Date().toISOString().slice(0, 10), -days);
  const out = records.map(r => {
    const pts = aggregate(r.points || [], mainAgg(r), r.lower);
    const sm = summarize(pts, r.lower, from, mainKind(r), r.value.activity || r.activity);
    const first = sm.inRange[0]?.[1];
    const rel = sm.gain && first ? Math.abs(sm.now - first) / Math.abs(first) : 0;
    return { r, gain: sm.gain, rel };
  }).filter(x => x.gain);
  return out.sort((a, b) => b.rel - a.rel).slice(0, n);
}
export const recordHref = (r) => keyHref(r);

/** A strength record as a multiple of trend weight on the day it was set. */
function ratioOf(r) {
  if (r.value.ratio) return r.value.ratio;
  if (r.value.kind !== 'kg' || r.value.per_hand) return null;
  const bw = trendKgOn(r.date);
  return bw ? r.value.v / bw : null;
}

const mainKind = (r) => r.series_kind || r.value.kind;
const mainAgg = (r) => (r.key?.startsWith('c:pace') ? 'week_best' : 'session');
const keyHref = (r) => `#/train/records/${encodeURIComponent(r.key)}`;

export async function render(root, params = []) {
  if (params[0]) return renderDetailPage(root, decodeURIComponent(params[0]));
  root.replaceChildren(loading());
  await loadSummary();
  const { records, filters } = await get('training/records', { series: 1 });
  const wide = matchMedia('(min-width: 1024px)').matches;
  let selKey = null;
  const side = h('div', { class: 'rec-side' });
  const draw = () => {
    const view = pref('ff_rec_view', 'trends');
    const range = rangeOf();
    const from = fromOf(range);
    const present = filters.filter(f => records.some(r => r.filter === f));
    const shown = records.filter(r => filter === 'All' || r.filter === filter);
    const viewTabs = h('div', { class: 'segmented big rec-view', role: 'tablist', 'aria-label': 'Records view' },
      [['best', 'Best'], ['trends', 'Trends']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(view === k), onclick: () => { setPref('ff_rec_view', k); draw(); } }, l)));
    const filterChips = h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Filter records' },
      ['All', ...present].map(f => h('button', { class: 'chip', 'aria-pressed': String(filter === f), onclick: () => { filter = f; draw(); } }, f)));
    const rangeChips = h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Range' },
      RANGES.map(r => h('button', { class: 'chip', role: 'radio', 'aria-checked': String(r === range), onclick: () => { setPref('ff_rec_range', r[0]); draw(); } }, r[1])));

    let list;
    if (view === 'best') {
      list = h('section', { class: 'card', 'aria-label': 'Records', style: { gap: 0 } },
        shown.length ? h('div', { class: 'list' }, shown.map(r => h('a', { class: 'list-row record-row linkish', href: keyHref(r) },
          h('div', { class: 'main' }, h('span', { class: 'title' }, r.name), h('span', { class: 'small muted' }, `${r.what}, ${shortDate(r.date).split(', ').slice(1).join(', ')}`)),
          h('span', { class: 'tag' }, r.tag),
          h('span', { class: 'num rec-val' }, recordValue(r.value), ratioOf(r) ? h('span', { class: 'tiny muted', style: { display: 'block', fontFamily: 'var(--body)', fontWeight: 500 } }, `${ratioOf(r).toFixed(2)}× bodyweight`) : null))))
          : h('p', { class: 'note' }, 'Log workouts and cardio and your records show up here.'));
    } else {
      // Most recently improved first, then the rest by date.
      const items = shown.map(r => {
        const pts = aggregate(r.points || [], mainAgg(r), r.lower);
        return { r, sm: summarize(pts, r.lower, from, mainKind(r), r.value.activity || r.activity) };
      }).sort((a, b) => (!!b.sm.gain - !!a.sm.gain) || (a.r.date < b.r.date ? 1 : -1));
      const tile = ({ r, sm }) => {
        const ratio = ratioOf(r);
        const body = [
          h('span', { class: 'rec-t-head' }, h('b', null, r.name), h('span', { class: 'tag' }, r.tag === 'Lift' ? 'Lift' : r.tag)),
          h('span', { class: 'rec-t-val' }, recordValue(r.value)),
          h('span', { class: 'small muted' }, sm.gain ? h('b', { class: 'gain' }, sm.gain) : 'No new record', ' ', sm.gain ? sinceText(range) : sinceText(range).replace('in ', 'in the last ').replace('all time', 'yet'),
            ratio ? `, ${ratio.toFixed(2)}× bodyweight` : ''),
        ];
        const open = (e) => { if (wide) { e.preventDefault(); selKey = r.key; showSide(r.key); root.querySelectorAll('.rec-tile').forEach(t => t.classList.toggle('sel', t.dataset.key === r.key)); } };
        return h('a', { class: 'rec-tile' + (selKey === r.key ? ' sel' : ''), href: keyHref(r), 'data-key': r.key, onclick: open },
          h('span', { class: 'rec-t-main' }, ...body), spark(sm, mainKind(r), r.value.activity || r.activity, COLOR(r), wide));
      };
      list = items.length
        ? h('section', { class: 'rec-tiles', 'aria-label': 'Record trends' }, ...items.map(tile))
        : h('section', { class: 'card' }, h('p', { class: 'note' }, 'Log workouts and cardio and your records show up here.'));
      if (wide && !selKey && items[0]) { selKey = items[0].r.key; queueMicrotask(() => showSide(selKey)); }
    }
    const main = h('div', { class: 'stack', style: { minWidth: 0 } },
      h('div', { class: 'rec-controls' }, viewTabs, view === 'trends' ? rangeChips : null), filterChips,
      view === 'trends' ? h('p', { class: 'small muted', style: { margin: 0 } }, 'Your best in each session over the range; runs show the best pace each week. Orange dots are new records. Tap one for more.') : null,
      list);
    root.replaceChildren(pageHead('Train', 'Records'),
      wide && view === 'trends' ? h('div', { class: 'rec-layout' }, main, side) : h('div', { style: { maxWidth: '760px' } }, main));
    side._redraw?.();
  };
  const showSide = (key) => { renderDetail(side, key, { embedded: true, onRange: draw }); };
  draw();
}

/* ---------- one record ---------- */

async function renderDetailPage(root, key) {
  root.replaceChildren(loading());
  await loadSummary();
  const box = h('div', { class: 'stack', style: { maxWidth: '760px' } });
  root.replaceChildren(pageHead('Records', '…'), box);
  await renderDetail(box, key, { onTitle: (t) => { root.querySelector('.page-head h1').textContent = t; } });
}

const measurePref = {};
const settingPref = {};

async function renderDetail(el, key, { embedded = false, onTitle, onRange } = {}) {
  el.replaceChildren(loading());
  let data;
  try { data = await get('training/record', { key }); } catch (e) { el.replaceChildren(h('p', { class: 'note' }, e.message)); return; }
  const { record: r, measures, recent } = data;
  const act = r.value.activity || r.activity;
  onTitle?.(r.name);
  const draw = () => {
    const range = rangeOf();
    const from = fromOf(range);
    const m = measures.find(x => x.id === measurePref[key]) || measures[0];
    const settings = [...new Set(m.points.map(p => p[2]).filter(Boolean))];
    const setting = settings.includes(settingPref[key]) ? settingPref[key] : 'all';
    const pts = aggregate(m.points.filter(p => setting === 'all' || p[2] === setting), m.agg, m.lower);
    const sm = summarize(pts, m.lower, from, m.kind, act);
    const vals = sm.inRange.map(p => plotVal(m.kind, p[1], act));
    const color = COLOR(r);
    const asBars = m.agg === 'week_sum' || m.kind === 'count' || m.kind === 'minutes';
    // Lifts: the heaviest set dashed under the estimated max, on the same sessions.
    let extra = [];
    if (m.id === 'main' && r.tag === 'Lift') {
      const hv = measures.find(x => x.id === 'heaviest');
      if (hv) { const by = new Map(hv.points.map(p => [p[0], p[1]])); extra = [{ values: sm.inRange.map(p => (by.has(p[0]) ? plotVal('kg', by.get(p[0])) : null)), color: 'var(--soft-primary)', width: 2, dash: '5 5' }]; }
    }
    const nowLabel = m.agg === 'week_sum' ? 'Best week' : m.id === 'main' ? (m.kind === 'pace' ? (SPEED.has(act) ? 'Best speed now' : 'Best pace now') : r.what) : `Best ${m.label.toLowerCase()}`;
    const nowText = m.id === 'main' && !m.agg.startsWith('week_sum') ? recordValue(r.value) : numText(m.kind, sm.now, act);
    const chartEl = vals.length > 1
      ? chart({ n: vals.length, w: embedded ? 360 : 640, h: embedded ? 200 : 220, compact: false,
          ...(asBars ? { bars: [{ values: vals, colorFn: (v, i) => (sm.prs[i] ? 'var(--kcal)' : (r.key.startsWith('c:') ? 'var(--soft-kcal)' : 'var(--soft-primary)')) }], yMin: 0 }
            : { lines: [...extra, { values: vals, color, endDot: true }], dots: [{ values: vals.map((v, i) => (sm.prs[i] ? v : null)), color: 'var(--kcal)', r: 5 }] }),
          xLabels: dateTicks(sm.inRange.map(p => p[0]), Math.min(4, vals.length)), yFormat: plotFmt(m.kind, act),
          label: `${r.name}, ${m.label.toLowerCase()}, ${range[1].toLowerCase()}: ${vals.length} ${m.agg === 'session' ? 'sessions' : 'weeks'}, best ${nowText}` })
      : h('p', { class: 'note' }, vals.length ? 'Only one session in this range. Pick a longer range to see a trend.' : 'Nothing logged in this range.');
    const recs = sm.records.slice().reverse();
    const ratio = m.id === 'main' ? ratioOf(r) : null;
    const notes = {
      pace: 'Sessions of 1 km (0.6 mi) or more, best each week. Faster is higher. Distance and time come from WHOOP when GPS was on, or what you typed.',
      main_lift: 'Estimated max from your best working set each session (Epley). Dashed: the heaviest weight you lifted that session.',
      volume: 'Weight times reps for every working set in the session.',
      week_sum: 'Totals for each week, Monday to Sunday.',
    };
    const note = m.kind === 'pace' ? notes.pace : m.id === 'main' && r.tag === 'Lift' ? notes.main_lift : m.id === 'volume' ? notes.volume : m.agg === 'week_sum' ? notes.week_sum : null;
    el.replaceChildren(...[
      embedded ? h('div', { class: 'card-head', style: { alignItems: 'baseline' } }, h('h2', null, r.name), h('a', { class: 'small', href: keyHref(r) }, 'Open')) : null,
      measures.length > 1 ? h('div', { class: 'segmented big rec-measures', role: 'tablist', 'aria-label': 'Measure' },
        measures.map(x => h('button', { role: 'tab', 'aria-selected': String(x === m), onclick: () => { measurePref[key] = x.id; draw(); } }, x.label))) : null,
      embedded ? null : h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Range' },
        RANGES.map(x => h('button', { class: 'chip', role: 'radio', 'aria-checked': String(x === range), onclick: () => { setPref('ff_rec_range', x[0]); draw(); onRange?.(); } }, x[1]))),
      settings.length > 1 ? h('div', { class: 'chip-row', role: 'radiogroup', 'aria-label': 'Where' },
        ['all', ...settings].map(x => h('button', { class: 'chip', role: 'radio', 'aria-checked': String(x === setting), onclick: () => { settingPref[key] = x; draw(); } }, x === 'all' ? 'All' : SETTING_NAME[x] || x))) : null,
      h('section', { class: 'card', 'aria-label': `${m.label} chart` },
        h('span', { class: 'small muted' }, nowLabel),
        h('div', { class: 'card-head', style: { alignItems: 'baseline' } }, h('span', { class: 'num', style: { fontSize: '40px' } }, nowText),
          sm.gain ? h('span', { class: 'small gain' }, `${sm.gain} ${sinceText(range)}`) : h('span', { class: 'small muted' }, `No new best ${range[2] ? `in ${range[1]}` : 'yet'}`)),
        ratio || (m.id === 'main' && recs.length) ? h('div', { class: 'rec-stats' },
          ratio ? h('span', null, h('b', null, `${ratio.toFixed(2)}×`), h('span', { class: 'tiny muted' }, 'Bodyweight')) : null,
          h('span', null, h('b', null, String(recs.filter(p => p[0] >= from).length)), h('span', { class: 'tiny muted' }, `Records ${range[2] ? `in ${range[1]}` : 'all time'}`)),
          h('span', null, h('b', null, String(sm.inRange.length)), h('span', { class: 'tiny muted' }, m.agg === 'session' ? 'Sessions' : 'Weeks'))) : null,
        chartEl,
        vals.length > 1 ? h('div', { class: 'legend' },
          h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '5px', background: 'var(--kcal)' } }), 'New record'),
          extra.length ? h('span', null, h('i', { style: { width: '14px', height: '3px', background: 'var(--soft-primary)' } }), 'Heaviest set') : null) : null,
        note ? h('p', { class: 'note small' }, note) : null),
      m.id === 'main' && recs.length ? h('section', { class: 'card', 'aria-label': 'Records set', style: { gap: 0 } },
        h('div', { class: 'card-head', style: { alignItems: 'center' } }, h('h2', null, 'Records set'), h('span', { class: 'badge' }, `${recs.length} in all`)),
        h('div', { class: 'list' }, ...recs.slice(0, embedded ? 4 : 8).map(p => h('div', { class: 'list-row' },
          h('span', { class: 'rec-dot', 'aria-hidden': 'true' }),
          h('div', { class: 'main' }, h('span', { class: 'title' }, numText(m.kind, p[1], act)), h('span', { class: 'small muted' }, shortDate(p[0]) + (p[2] && SETTING_NAME[p[2]] ? `, ${SETTING_NAME[p[2]].toLowerCase()}` : '')))))),
        recs.length > (embedded ? 4 : 8) ? h('p', { class: 'small muted', style: { margin: '8px 0 0' } }, `And ${recs.length - (embedded ? 4 : 8)} earlier.`) : null) : null,
      !embedded && recent.length ? h('section', { class: 'card', 'aria-label': 'Recent sessions', style: { gap: 0 } }, h('h2', null, 'Recent sessions'),
        h('div', { class: 'list' }, ...recent.map(c => h(c.id ? 'a' : 'div', { class: 'list-row' + (c.id ? ' linkish' : ''), href: c.id ? `#/train/cardio/${c.id}` : null },
          h('div', { class: 'main' }, h('span', { class: 'title' }, shortDate(c.date)),
            h('span', { class: 'small muted' }, [c.distance_m ? fmtDist(c.distance_m) : null, c.duration_s ? fmtDur(c.duration_s) : null, c.rounds ? `${c.rounds} rounds` : null,
              c.setting && SETTING_NAME[c.setting] ? SETTING_NAME[c.setting].toLowerCase() : null, c.whoop ? 'WHOOP' : null].filter(Boolean).join(' · '))),
          c.distance_m && c.duration_s ? h('b', null, fmtPace(c.activity, c.distance_m, c.duration_s)) : null)))) : null,
      r.exercise_id ? h('a', { class: 'btn', href: `#/train/exercise/${r.exercise_id}`, style: { alignSelf: 'flex-start' } }, 'Full exercise history') : null,
    ].filter(Boolean));
  };
  el._redraw = draw;
  draw();
}
