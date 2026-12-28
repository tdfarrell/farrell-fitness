// Output and training analytics screens: Output (#/train/output), Training load (#/train/load),
// Muscles (#/train/muscles), Next steps (#/train/next), Endurance (#/train/endurance) and
// Benchmark day (#/train/benchmark). Data from the output and training/analytics routes.
import { h, icon, fmt0, fmt1, todayISO, shortDate, toast, openSheet } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, liftDisplay, wUnit, imperial, fromDisplayW } from '../store.js';
import { pageHead, loading } from '../components.js';
import { addDays } from '../tdee.js';
import { fmtHold, parseHold } from '../hold.js';
import { fmtPace } from './cardio.js';

export const BAND_OF = (o) => (o < 10 ? 'Light' : o < 14 ? 'Moderate' : o < 18 ? 'Hard' : 'All out');
const wkday = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
const md = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** The Output ring: an arc out of 21. */
export function outputRing(o, size = 168, label = true) {
  const r = 70, C = 2 * Math.PI * r;
  return h('div', { class: 'out-ring', style: { width: `${size}px`, height: `${size}px` }, role: 'img', 'aria-label': `Output ${fmt1(o)} of 21, ${BAND_OF(o)}` },
    h('svg', { viewBox: '0 0 168 168', 'aria-hidden': 'true' },
      h('circle', { cx: 84, cy: 84, r, fill: 'none', stroke: 'var(--output-3)', 'stroke-width': 14 }),
      h('circle', { cx: 84, cy: 84, r, fill: 'none', stroke: 'var(--output)', 'stroke-width': 14, 'stroke-linecap': 'round', 'stroke-dasharray': `${(C * Math.min(1, o / 21)).toFixed(1)} ${C.toFixed(1)}`, transform: 'rotate(-90 84 84)' })),
    label ? h('span', { class: 'out-num' }, h('b', { style: size < 100 ? { fontSize: '18px' } : null }, fmt1(o)), size >= 100 ? h('span', { class: 'small muted' }, BAND_OF(o)) : null) : null);
}
const scale = (o) => h('div', { class: 'stack', style: { gap: '4px' } },
  h('div', { class: 'out-scale', 'aria-hidden': 'true' }, ['Light', 'Moderate', 'Hard', 'All out'].map(b => h('span', { class: BAND_OF(o) === b ? 'on' : '' }))),
  h('div', { class: 'out-scale-labels', 'aria-hidden': 'true' }, h('span', null, 'Light 0–9'), h('span', null, 'Mod'), h('span', null, 'Hard'), h('span', null, 'All out')));
const SOURCE = { hr_sets: 'heart rate + sets', hr: 'heart rate', whoop_sets: 'WHOOP zones + sets', whoop: 'WHOOP heart rate zones', sets: 'sets + effort', effort: 'effort × minutes' };

export async function render(root, sub) {
  root.replaceChildren(loading());
  await loadSummary();
  if (sub === 'output') return renderOutput(root);
  const a = await get('training/analytics');
  ({ load: renderLoad, muscles: renderMuscles, next: renderNext, endurance: renderEndurance, benchmark: renderBenchmark }[sub] || renderOutput)(root, a);
}

/* ---------- Output ---------- */
async function renderOutput(root) {
  const today = todayISO();
  const [o7, o35] = await Promise.all([get('output', { from: addDays(today, -6), to: today }), get('output', { from: addDays(today, -34), to: today })]);
  // Today, or yesterday when nothing has happened yet today.
  let day = o7.days[o7.days.length - 1];
  if (!day.load && o7.days.length > 1) day = o7.days[o7.days.length - 2];
  const parts = [...day.activities.map(a => ({ name: a.name, minutes: a.minutes, out: a.output, heart: a.heart, muscle: a.muscle, href: a.type === 'workout' ? `#/train/${a.id}` : a.type === 'cardio' ? `#/train/cardio/${a.id}` : null, source: a.source })),
    day.everyday > 0 ? { name: 'Everyday movement', minutes: null, out: day.everyday_output, heart: day.everyday, muscle: 0, note: 'Steps and active energy outside workouts' } : null].filter(Boolean);
  const avg7 = o7.days.filter(d => d.date < today || d.load).reduce((a, d, _, all) => a + d.output / all.length, 0);
  const W = 358, H = 140, n = o7.days.length, bw = (W - 8) / n;
  const chartSvg = h('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Output by day: ${o7.days.map(d => `${wkday(d.date)} ${fmt1(d.output)}`).join(', ')}` },
    ...[10, 14, 18].map(v => h('line', { x1: 0, x2: W, y1: 120 - (v / 21) * 110, y2: 120 - (v / 21) * 110, stroke: 'var(--rule)', 'stroke-dasharray': '3 3' })),
    ...o7.days.flatMap((d, i) => {
      const hh = (d.output / 21) * 110;
      return [h('rect', { x: 4 + i * bw + bw * 0.2, y: 120 - hh, width: bw * 0.6, height: Math.max(1, hh), rx: 4, fill: d.output >= 14 ? 'var(--output)' : 'var(--output-2)' }),
        h('text', { x: 4 + i * bw + bw / 2, y: 136, 'text-anchor': 'middle' }, wkday(d.date).slice(0, 1))];
    }));
  const p = o7.profile;
  const row = (x) => h(x.href ? 'a' : 'div', { class: 'list-row' + (x.href ? ' linkish' : ''), href: x.href },
    h('div', { class: 'main' }, h('span', { class: 'title' }, x.name), h('span', { class: 'small muted' }, x.note || [x.minutes ? `${x.minutes} min` : null, SOURCE[x.source]].filter(Boolean).join(', ')),
      h('div', { class: 'part-bar', role: 'img', 'aria-label': `Heart ${fmt0(x.heart)}, muscle ${fmt0(x.muscle)}`, style: { marginTop: '6px' } },
        h('span', { style: { width: `${(x.heart / Math.max(1, x.heart + x.muscle)) * 100}%`, background: 'var(--output)' } }),
        h('span', { style: { width: `${(x.muscle / Math.max(1, x.heart + x.muscle)) * 100}%`, background: 'var(--primary)' } }))),
    h('span', { class: 'num', style: { fontSize: '24px', minWidth: '44px', textAlign: 'right' } }, fmt1(x.out)));
  const chip = (t) => h('span', { class: 'chip', 'aria-pressed': 'false' }, t);
  root.replaceChildren(
    pageHead(day.date === today ? 'Today' : shortDate(day.date), 'Output'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Day Output' },
        h('div', { style: { display: 'flex', gap: '18px', alignItems: 'center', flexWrap: 'wrap' } }, outputRing(day.output),
          h('div', { class: 'stack', style: { gap: '6px', flex: '1 1 160px' } },
            h('span', { class: 'small muted' }, 'Day Output, 0 to 21'),
            h('span', null, `How hard ${day.date === today ? 'today' : 'that day'} was for you: workouts, heart rate and everyday movement together.`),
            h('span', { class: 'small muted' }, `7-day average ${fmt1(avg7)}`))),
        scale(day.output)),
      h('section', { class: 'card', 'aria-label': 'What built it', style: { gap: 0 } },
        h('div', { class: 'card-head' }, h('h2', null, 'What built it'), h('span', { class: 'legend' },
          h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: 'var(--output)' } }), 'Heart'),
          h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: 'var(--primary)' } }), 'Muscle'))),
        parts.length ? h('div', { class: 'list' }, parts.map(row)) : h('p', { class: 'note' }, 'Nothing logged yet.'),
        h('p', { class: 'tiny muted', style: { marginTop: '8px' } }, "The day isn't the sum of its parts: load adds up, then turns into one 0 to 21 score.")),
      h('section', { class: 'card', 'aria-label': 'Last 7 days' },
        h('div', { class: 'card-head' }, h('h2', null, 'Last 7 days'), h('span', { class: 'small muted' }, `average ${fmt1(avg7)}`)), chartSvg),
      h('details', { class: 'card how-card' },
        h('summary', null, h('h2', { style: { display: 'inline' } }, 'How Output is worked out')),
        h('div', { class: 'stack', style: { gap: '10px', marginTop: '10px' } },
          h('div', { class: 'chips' }, chip(`Max HR ${p.max_hr} (${p.max_hr_source === 'yours' ? 'yours' : 'from age'})`), chip(`Resting HR ${fmt0(p.rest_hr)}${p.rest_hr_source === '30-day' ? ', 30-day' : ''}`),
            chip(`Personal scale K ${fmt0(o7.k)}${o7.k_days < 14 ? ', starting value' : ''}`), p.hr_meds ? chip('Leaning on effort (medication)') : null),
          h('p', { class: 'small' }, h('b', null, 'Heart: '), 'every minute of watch heart rate adds load by how far into your range it is (Banister TRIMP), so hard minutes count a lot more than easy ones. For a workout with sets, 60% of it counts, and less if you rate the session under 8, because lifting raises heart rate more than the work it does and the sets are counted too.'),
          h('p', { class: 'small' }, h('b', null, 'Muscle: '), 'every working set adds load by how heavy it was for you, how close to failure (set effort) and how big the muscle is. Jumps add foot contacts.'),
          h('p', { class: 'small' }, h('b', null, 'No heart rate? '), 'Session effort × minutes stands in. A medication that slows your heart rate switches heart rate off for Output in Settings.'),
          h('p', { class: 'small muted' }, 'Output = 21 × (1 − e^(−load ÷ K)). K comes from your own last 90 days, so your hard days land around 17 and the scale fits you. It never drops below 60, so a few light weeks don\'t make an easy session look hard.'),
          h('a', { class: 'small', href: '#/settings', style: { fontWeight: 600 } }, 'Heart rate settings')))));
}

/* ---------- Training load ---------- */
const LOAD_COLORS = { lifting: 'var(--lift)', cardio: 'var(--kcal)', boxing: 'var(--red)', stretching: 'var(--green)', walks: 'var(--soft-primary)' };
function renderLoad(root, a) {
  const L = a.load;
  const chg = L.prev_week_load ? Math.round((L.week_load / L.prev_week_load - 1) * 100) : null;
  const max = Math.max(60, ...L.days.map(d => d.total));
  const weeks = L.weeks.slice(-12);
  const wmax = Math.max(1, ...weeks.map(w => w.load));
  const jump = [...weeks].reverse().find(w => w.jump);
  root.replaceChildren(
    pageHead(`Last week, ${md(L.last_week)} to ${md(addDays(L.last_week, 6))}`, 'Training load'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Weekly load' },
        h('div', { class: 'card-head', style: { alignItems: 'flex-end' } },
          h('span', { class: 'stat' }, h('span', { class: 'label' }, 'Weekly load'), h('span', { class: 'num', style: { fontSize: '40px' } }, fmt0(L.week_load))),
          chg != null ? h('span', { class: 'small', style: { fontWeight: 600 } }, `${chg >= 0 ? '+' : '−'}${Math.abs(chg)}% on the week before`) : null),
        h('div', { class: 'stack-bars', role: 'img', 'aria-label': L.days.map(d => `${wkday(d.date)} ${d.total}`).join(', ') },
          L.days.map(d => h('span', { class: 'sb' }, h('span', { class: 'sb-col' }, Object.entries(d.by).filter(([, v]) => v).map(([k, v]) => h('span', { style: { height: `${(v / max) * 110}px`, background: LOAD_COLORS[k] } }))),
            h('span', { class: 'tiny muted' }, wkday(d.date).slice(0, 2))))),
        h('div', { class: 'legend' }, Object.entries(LOAD_COLORS).map(([k, c]) => h('span', null, h('i', { style: { width: '10px', height: '10px', borderRadius: '2px', background: c } }), k[0].toUpperCase() + k.slice(1)))),
        h('div', { class: 'grid-2', style: { borderTop: '1px solid var(--rule)', paddingTop: '12px' } },
          h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, L.monotony ?? '-'), h('span', { class: 'label' }, 'Monotony: how alike the days were. Under 2 is varied')),
          h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, L.stress != null ? fmt0(L.stress) : '-'), h('span', { class: 'label' }, 'Weekly stress: load × monotony')))),
      h('section', { class: 'card', 'aria-label': '12 weeks' },
        h('h2', null, '12 weeks'),
        h('svg', { class: 'chart', viewBox: '0 0 358 140', role: 'img', 'aria-label': weeks.map(w => `${md(w.week)} ${w.load}${w.jump ? ', a jump' : ''}`).join('; ') },
          ...weeks.flatMap((w, i) => { const bw = 350 / weeks.length, hh = (w.load / wmax) * 105; return [
            h('rect', { x: 4 + i * bw + bw * 0.18, y: 118 - hh, width: bw * 0.64, height: Math.max(1, hh), rx: 3, fill: w.jump ? 'var(--kcal)' : 'var(--lift)' }),
            w.jump ? h('text', { x: 4 + i * bw + bw / 2, y: 112 - hh, 'text-anchor': 'middle', style: 'fill: var(--warn-ink); font-weight: 600' }, `+${w.change_pct}%`) : null,
            i % 3 === 0 ? h('text', { x: 4 + i * bw + bw / 2, y: 136, 'text-anchor': 'middle' }, md(w.week)) : null].filter(Boolean); })),
        jump ? h('p', { class: 'callout warn small', style: { margin: 0 } }, `The week of ${md(jump.week)} jumped ${jump.change_pct}% on the one before. Fine now and then; stacking big jumps week after week is the pattern to avoid. It isn't an injury predictor on its own.`) : null),
      h('details', { class: 'card how-card' }, h('summary', null, h('h2', { style: { display: 'inline' } }, 'How load is counted')),
        h('p', { class: 'small', style: { marginTop: '10px' } }, 'Session load is effort (1 to 10) × minutes, the session-RPE method coaches use. Lifting uses your session effort, or the average set effort; cardio uses the effort you log (5 if you skip it); stretching counts lightly. Monotony is the week\'s average daily load ÷ how much it varied (Foster). Weekly stress is load × monotony.'))));
}

/* ---------- Muscles ---------- */
function renderMuscles(root, a) {
  const M = a.muscles;
  const list = M.list.filter(m => m.sets > 0 || ['Back', 'Chest', 'Quads', 'Glutes', 'Shoulders', 'Hamstrings'].includes(m.muscle));
  const under = list.filter(m => m.sets < 10);
  const max = Math.max(22, ...list.map(m => m.sets));
  const tot = M.effort.low + M.effort.mid + M.effort.high;
  const bal = (a1, b1, la, lb) => h('div', { class: 'stack', style: { gap: '4px' } },
    h('div', { class: 'kv' }, h('span', { style: { fontWeight: 600 } }, `${la} ${fmt0(a1)} / ${lb.toLowerCase()} ${fmt0(b1)}`), h('span', { class: 'small muted' }, a1 + b1 ? `${fmt0((a1 / (a1 + b1)) * 100)}% ${la.toLowerCase()}` : '')),
    h('div', { class: 'balance', role: 'img', 'aria-label': `${la} ${a1} sets, ${lb} ${b1} sets` }, h('span', { style: { width: `${(a1 / Math.max(1, a1 + b1)) * 100}%`, background: 'var(--primary)' } }), h('span', { style: { flex: 1, background: 'var(--kcal)' } })));
  root.replaceChildren(
    pageHead(`Last week, ${md(M.week)} to ${md(addDays(M.week, 6))}`, 'Muscles'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Summary' },
        h('p', { class: 'hero-sentence', style: { margin: 0, color: 'var(--ink)' } }, under.length ? `${under.length} muscle${under.length === 1 ? '' : 's'} got under 10 sets: ${under.map(m => m.muscle.toLowerCase()).join(', ')}.` : 'Every main muscle got 10 sets or more.'),
        h('span', { class: 'small muted' }, 'Research on muscle growth points to about 10 to 20 hard sets a week per muscle. A muscle it also works counts as half a set.')),
      h('section', { class: 'card', 'aria-label': 'Sets per muscle' },
        h('div', { class: 'card-head' }, h('h2', null, 'Sets per muscle'), h('span', { class: 'small muted' }, 'shaded: 10 to 20')),
        ...list.map(m => h('div', { class: 'musc-row' }, h('span', { class: 'small', style: { fontWeight: 600 } }, m.muscle),
          h('span', { class: 'musc-track', role: 'img', 'aria-label': `${m.muscle} ${fmt1(m.sets)} sets` },
            h('span', { class: 'musc-band', style: { left: `${(10 / max) * 100}%`, width: `${(10 / max) * 100}%` } }),
            h('span', { class: 'musc-fill', style: { width: `${(m.sets / max) * 100}%`, background: m.sets < 10 ? 'var(--kcal)' : 'var(--primary)' } })),
          h('span', { class: 'num small', style: { textAlign: 'right' } }, fmt1(m.sets).replace('.0', ''))))),
      h('section', { class: 'card', 'aria-label': 'How often' },
        h('div', { class: 'card-head' }, h('h2', null, 'How often'), h('span', { class: 'small muted' }, 'twice a week is the usual target')),
        h('div', { class: 'freq-grid' }, h('span'), ...'MTWTFSS'.split('').map(x => h('span', { class: 'tiny muted', style: { textAlign: 'center' } }, x)),
          ...list.flatMap(m => [h('span', { class: 'small' }, m.muscle), ...Array.from({ length: 7 }, (_, i) => h('span', { class: 'freq-dot' + (m.days.includes(i) ? ' on' : ''), 'aria-hidden': 'true' }))])),
        h('p', { class: 'tiny muted' }, list.filter(m => m.days.length === 1).map(m => `${m.muscle} trained once.`).join(' ') || ' ')),
      h('section', { class: 'card', 'aria-label': 'Balance' },
        h('h2', null, 'Balance'), bal(M.push, M.pull, 'Push', 'Pull'), bal(M.quads, M.hams, 'Quads', 'Hamstrings'),
        h('p', { class: 'note small' }, 'Pull at or above push is a common goal for shoulder health. Quads tend to outweigh hamstrings; a bigger gap than 2 to 1 is worth evening up.')),
      tot ? h('section', { class: 'card', 'aria-label': 'Working-set effort' },
        h('div', { class: 'card-head' }, h('h2', null, 'Working-set effort'), h('span', { class: 'small muted' }, `${fmt0((M.effort.mid / tot) * 100)}% at 7 to 9`)),
        h('div', { class: 'balance', role: 'img', 'aria-label': `6 or less ${M.effort.low}, 7 to 9 ${M.effort.mid}, 10 ${M.effort.high}` },
          h('span', { style: { width: `${(M.effort.low / tot) * 100}%`, background: 'var(--soft-primary)' } }), h('span', { style: { width: `${(M.effort.mid / tot) * 100}%`, background: 'var(--primary)' } }), h('span', { style: { flex: 1, background: 'var(--kcal)' } })),
        h('div', { class: 'legend' }, h('span', null, '6 or less'), h('span', null, '7 to 9, the useful range'), h('span', null, '10, to failure'))) : null));
}

/* ---------- Next steps ---------- */
function renderNext(root, a) {
  const { ready, stalled } = a.next;
  const sugText = (r) => {
    const s = r.suggest;
    if (s.kind === 'kg') return `${liftDisplay(s.v)} ${wUnit()}`;
    if (s.kind === 'added') return `+${liftDisplay(s.v)} ${wUnit()}`;
    if (s.kind === 'assist') return `${liftDisplay(s.v)} ${wUnit()} assist`;
    if (s.kind === 'band') return s.v;
    if (s.kind === 'level') return `Level ${s.v}`;
    return '';
  };
  root.replaceChildren(
    pageHead('Strength', 'Next steps'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Ready to move up', style: { gap: 0 } },
        h('h2', { style: { marginBottom: '6px' } }, 'Ready to move up'),
        ready.length ? ready.map(r => h('a', { class: 'next-row linkish', href: `#/train/exercise/${r.exercise_id}` },
          h('span', { class: 'main' }, h('span', { class: 'title' }, r.name), h('span', { class: 'small muted' }, `Hit ${r.reps} on all ${r.sets} sets. Next: ${r.suggest.note}, sets of ${r.suggest.reps}.`)),
          h('span', { class: 'next-to' }, sugText(r)))) : h('p', { class: 'note' }, 'Nothing yet. When you hit the top of an exercise\'s rep range on every working set, it shows here with the next weight, band or level.')),
      h('section', { class: 'card', 'aria-label': 'Stalled', style: { gap: 0 } },
        h('h2', { style: { marginBottom: '6px' } }, 'Stalled'),
        stalled.length ? stalled.map(r => h('a', { class: 'next-row linkish', href: `#/train/exercise/${r.exercise_id}` },
          h('span', { class: 'main' }, h('span', { class: 'title' }, r.name),
            h('span', { class: 'small muted' }, r.e1rm_kg ? `No new best for ${r.sessions} sessions (e1RM ${liftDisplay(r.e1rm_kg)} ${wUnit()}). Try a lighter week, a back-off set or a variation.` : `Assistance hasn't dropped in ${r.sessions} sessions. Try slower negatives or a band.`)),
          h('span', { class: 'badge warn' }, 'Stalled'))) : h('p', { class: 'note' }, 'No stalls in the last 8 weeks.')),
      h('details', { class: 'card how-card' }, h('summary', null, h('h2', { style: { display: 'inline' } }, 'How suggestions work')),
        h('p', { class: 'small', style: { marginTop: '10px' } }, `Double progression: once every working set reaches the top of the rep range set on the exercise (12 for weights and 15 for bodyweight when none is set), add the smallest jump and start again at the bottom. Jumps: ${imperial() ? '5 lb, 10 lb for barbell lower-body lifts' : '2.5 kg, 5 kg for barbell lower-body lifts'}, the next kettlebell, the next band (then two together), less assistance, or a weight vest for bodyweight moves.`))));
}

/* ---------- Endurance ---------- */
function renderEndurance(root, a) {
  const E = a.endurance;
  const tot = E.easy + E.moderate + E.hard;
  const pc = (v) => (tot ? Math.round((v / tot) * 100) : 0);
  const p = E.pace140;
  const first = p[0], last = p[p.length - 1];
  const sec = (v) => fmtPace('Run', 1000, v);
  root.replaceChildren(
    pageHead('Cardio, last 4 weeks', 'Endurance'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card', 'aria-label': 'Easy and hard' },
        h('div', { class: 'card-head' }, h('h2', null, 'Easy and hard'), h('span', { class: 'small muted' }, `${fmt0(tot)} min`)),
        tot ? h('div', { class: 'balance', role: 'img', 'aria-label': `Easy ${pc(E.easy)} percent, moderate ${pc(E.moderate)}, hard ${pc(E.hard)}` },
          h('span', { style: { width: `${pc(E.easy)}%`, background: 'var(--green)' } }), h('span', { style: { width: `${pc(E.moderate)}%`, background: 'var(--yellow)' } }), h('span', { style: { flex: 1, background: 'var(--red)' } })) : null,
        h('div', { class: 'legend' }, h('span', null, `Easy ${pc(E.easy)}%`), h('span', null, `Moderate ${pc(E.moderate)}%`), h('span', null, `Hard ${pc(E.hard)}%`)),
        h('p', { class: 'note small' }, 'Endurance athletes do most of their time easy (zones 1 and 2). Some plans aim for about 80% easy; there\'s no single right split. Zones come from watch heart rate, or from effort without it.')),
      h('section', { class: 'card', 'aria-label': 'Pace at 140 bpm' },
        h('div', { class: 'card-head', style: { alignItems: 'flex-end' } },
          h('span', { class: 'stat' }, h('span', { class: 'label' }, 'Run pace at 140 bpm'), h('span', { class: 'num', style: { fontSize: '34px' } }, last ? sec(last.sec_per_km) : '-')),
          first && last && first !== last ? h('span', { class: 'small', style: { fontWeight: 600 } }, `${Math.abs(Math.round((first.sec_per_km - last.sec_per_km) * (imperial() ? 1.609 : 1)))} s ${first.sec_per_km > last.sec_per_km ? 'faster' : 'slower'} since ${md(first.week)}`) : null),
        h('p', { class: 'note small' }, p.length ? 'Each run adjusted to the same heart rate along your own pace-to-heart-rate line. Faster at the same heart rate is aerobic fitness improving.' : 'Needs 4 or more runs with heart rate.')),
      h('section', { class: 'card', 'aria-label': 'Heart rate drift', style: { gap: 0 } },
        h('h2', { style: { marginBottom: '6px' } }, 'Heart rate drift'),
        E.runs.length ? E.runs.map(r => h('div', { class: 'list-row' },
          h('div', { class: 'main' }, h('span', { class: 'title' }, `${md(r.date)}, ${fmtHold(r.duration_s)}`), h('span', { class: 'small muted' }, 'Second half against the first, after a 10-minute warm-up')),
          h('span', { class: 'badge' + (r.drift < 5 ? ' ok' : ' warn') }, `${fmt1(r.drift)}%`))) : h('p', { class: 'note' }, 'Needs runs of 40 minutes or more with a start time and watch heart rate.'),
        h('p', { class: 'tiny muted', style: { marginTop: '8px' } }, 'Under 5% at a steady pace is a coaches\' rule of thumb for a solid aerobic base.'))));
}

/* ---------- Benchmark day ---------- */
const TESTS = [
  { key: 'grip', name: 'Grip strength', unit: 'kg', better: 'high', grip: true },
  { key: 'pushups', name: 'Push-ups, one set', unit: 'reps', better: 'high' },
  { key: 'plank', name: 'Plank', unit: 'time', better: 'high' },
  { key: '5k', name: '5 km run', unit: 'time', better: 'low' },
  { key: 'boxjump', name: 'Box jump', unit: 'cm', better: 'high' },
];
async function renderBenchmark(root) {
  const s = state.settings;
  const tests = [...TESTS, ...(s.benchmark_tests || [])];
  const all = (await get('measurements')).measurements.filter(m => m.kind === 'grip' || m.kind.startsWith('bm_'));
  const kindOf = (t) => (t.grip ? 'grip' : `bm_${t.key}`);
  const dates = [...new Set(all.map(m => m.date))].sort();
  const lastD = dates[dates.length - 1] || null, prevD = dates[dates.length - 2] || null;
  const next = lastD ? addDays(lastD, 84) : null;
  const val = (t, d) => { const m = all.find(x => x.kind === kindOf(t) && x.date === d); return m ? (t.grip ? Math.max(m.value, m.value2 || 0) : m.value) : null; };
  const fmtV = (t, v) => (v == null ? '-' : t.unit === 'time' ? fmtHold(v) : t.unit === 'kg' ? `${liftDisplay(v)} ${wUnit()}` : t.unit === 'cm' ? `${imperial() ? fmt1(v / 2.54) : fmt0(v)} ${imperial() ? 'in' : 'cm'}` : `${fmt0(v)}`);
  const log = (t) => {
    const a = h('input', { id: 'bm-a', inputmode: t.unit === 'time' ? 'numeric' : 'decimal', placeholder: t.unit === 'time' ? 'm:ss' : '' });
    const b = t.grip ? h('input', { id: 'bm-b', inputmode: 'decimal' }) : null;
    const dt = h('input', { id: 'bm-d', type: 'date', value: todayISO(), max: todayISO() });
    const parse = (v) => (t.unit === 'time' ? parseHold(v) : t.unit === 'kg' ? fromDisplayW(parseFloat(v)) : t.unit === 'cm' ? (imperial() ? parseFloat(v) * 2.54 : parseFloat(v)) : parseFloat(v));
    const sh = openSheet({ title: t.name, body: h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      const v = parse(a.value), v2 = b ? parse(b.value) : null;
      if (!v) { toast('Enter a result', 'error'); return; }
      try { await post('measurements/save', { kind: kindOf(t), date: dt.value, value: v, value2: v2 || null }); sh.close(); toast('Saved'); renderBenchmark(root); }
      catch (err) { toast(err.message, 'error'); }
    } },
      h('label', { class: 'field', for: 'bm-d' }, 'Date', dt),
      h('label', { class: 'field', for: 'bm-a' }, t.grip ? `Left hand (${wUnit()})` : `Result${t.unit === 'time' ? '' : ` (${t.unit === 'kg' ? wUnit() : t.unit === 'cm' ? (imperial() ? 'in' : 'cm') : t.unit})`}`, a),
      b ? h('label', { class: 'field', for: 'bm-b' }, `Right hand (${wUnit()})`, b) : null,
      h('button', { class: 'btn primary block', type: 'submit' }, 'Save')) });
  };
  root.replaceChildren(
    pageHead('Every 12 weeks', 'Benchmark day'),
    h('div', { class: 'stack', style: { maxWidth: '760px' } },
      h('section', { class: 'card next-up', 'aria-label': 'Next benchmark' },
        h('span', { class: 'eyebrow-orange' }, 'Next benchmark'),
        h('span', { class: 'num', style: { fontSize: '30px' } }, next ? new Date(next + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : 'Whenever you like'),
        h('span', { class: 'small on-deep-muted' }, 'The same tests, fresh, on a rest-day morning. About 45 minutes with warm-ups.'),
        h('a', { class: 'btn kcal', href: '#/train/schedule', style: { alignSelf: 'flex-start' } }, 'Put it on the schedule')),
      h('section', { class: 'card', 'aria-label': 'Tests' },
        h('div', { class: 'fuel-table three' },
          h('div', { class: 'fuel-row head' }, h('span', null, 'Test'), h('span', null, prevD ? md(prevD) : 'Before'), h('span', null, lastD ? md(lastD) : 'Last')),
          ...tests.map(t => {
            const a1 = val(t, prevD), b1 = val(t, lastD);
            const better = a1 != null && b1 != null && (t.better === 'high' ? b1 > a1 : b1 < a1);
            return h('button', { class: 'fuel-row bm-row', onclick: () => log(t), 'aria-label': `${t.name}, log a result` },
              h('span', null, t.name), h('span', { class: 'num' }, fmtV(t, a1)), h('span', { class: 'num', style: { color: better ? 'var(--green)' : 'inherit' } }, fmtV(t, b1)));
          })),
        h('p', { class: 'tiny muted' }, 'Tap a test to log a result.')),
      h('p', { class: 'note small' }, 'Why grip: in large studies, weaker grip goes with higher risk of illness and death in later life. It\'s observational, a marker of overall strength rather than something to train for its own sake.')));
}
