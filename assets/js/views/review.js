// Reviews: your week (the weekly report), month and year on one screen.
import { h, icon, fmt0, fmt1, todayISO, shortDate } from '../ui.js';
import { get } from '../api.js';
import { state, loadSummary, wUnit, toDisplayW, liftDisplay, imperial } from '../store.js';
import { pageHead, loading } from '../components.js';
import { chart } from '../charts.js';
import { addDays } from '../tdee.js';
import { mean, targetsOn, weekStart } from '../stats.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };

function periodSwitch(cur) {
  return h('nav', { class: 'segmented big', 'aria-label': 'Review period' },
    h('a', { href: '#/review', 'aria-current': cur === 'week' ? 'page' : null }, 'Week'),
    h('a', { href: '#/review/month', 'aria-current': cur === 'month' ? 'page' : null }, 'Month'),
    h('a', { href: '#/review/year', 'aria-current': cur === 'year' ? 'page' : null }, 'Year'));
}

export async function render(root, params) {
  const [kind, which] = params;
  if (kind === 'month') return renderMonth(root, /^\d{4}-\d{2}$/.test(which || '') ? which : null);
  if (kind === 'year') return renderYear(root, /^\d{4}$/.test(which || '') ? which : null);
  const report = await import('./report.js');
  await report.render(root, kind && /^\d{4}-\d{2}-\d{2}$/.test(kind) ? [kind] : []);
  root.querySelector('.page-head')?.after(h('div', { style: { margin: '0 0 12px' } }, periodSwitch('week')));
}

/* ---------- shared bits ---------- */

const tile = (v, label, sub, good) => h('div', { class: 'card stat-tile' }, h('span', { class: 'num', style: { fontSize: '28px' } }, v), h('span', { class: 'label' }, label),
  sub ? h('span', { class: 'tiny', style: { fontWeight: 600, color: good === true ? 'var(--green)' : good === false ? 'var(--warn-ink)' : 'var(--muted)' } }, sub) : null);
const win = (ic, text) => h('div', { class: 'list-row' }, h('span', { class: 'win-ic', 'aria-hidden': 'true' }, icon(ic, 18)), h('div', { class: 'main' }, h('span', null, text)));
const pctChange = (a, b) => (b ? Math.round((a / b - 1) * 100) : null);
const trendAt = (d) => (state.model?.series || []).filter(s => s.date <= d && s.trend != null).pop()?.trend ?? null;

function foodDays(from, to) {
  const { summary, settings, targets } = state;
  const ctx = { checkins: summary.checkins, settings, current: state.baseTargets || targets };
  return summary.days.filter(d => d.date >= from && d.date <= to).map(d => {
    const t = targetsOn(d.date, ctx);
    const logged = (d.entries > 0 || d.status === 'fasted') && d.status !== 'exclude';
    const on = logged && Math.abs(d.kcal / (t.kcal || 1) - 1) <= 0.05 && d.protein >= t.protein - 10;
    const over = logged && d.kcal > t.kcal * 1.05;
    return { ...d, t, logged, on, over };
  });
}

function calendar(days, from) {
  const pad = (new Date(from + 'T12:00:00Z').getUTCDay() + 6) % 7;
  return h('div', { class: 'month-cal', role: 'img', 'aria-label': `${days.filter(d => d.on).length} days on target, ${days.filter(d => d.over).length} over, ${days.filter(d => !d.logged && d.date <= todayISO()).length} not logged` },
    ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => h('span', { class: 'mc-h' }, x)),
    Array.from({ length: pad }, () => h('span')),
    days.map(d => h('span', { class: 'mc-d ' + (d.date > todayISO() ? 'future' : d.on ? 'on' : d.over ? 'over' : d.logged ? 'logged' : 'none') }, String(+d.date.slice(8)))));
}

function compareTable(rows) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
    h('thead', null, h('tr', null, rows[0].map((t, i) => h('th', { scope: 'col', class: i ? 'r' : '' }, t)))),
    h('tbody', null, rows.slice(1).map(r => h('tr', null, r.slice(0, 4).map((c, i) => h('td', { class: i ? 'r' : '', style: i === 3 && r[4] ? { color: r[4] === 'good' ? 'var(--green)' : 'var(--warn-ink)', fontWeight: 700 } : null }, c)))))));
}

/* ---------- month ---------- */

async function renderMonth(root, ym) {
  root.replaceChildren(loading());
  await loadSummary();
  const today = todayISO();
  ym ||= today.slice(0, 7);
  const from = `${ym}-01`, to = monthEnd(ym) > today ? today : monthEnd(ym);
  const prevYm = shiftMonth(ym, -1);
  const [r, out] = await Promise.all([get('review', { from, to }), get('output', { from, to }).catch(() => null)]);
  const days = foodDays(from, monthEnd(ym));
  const pdays = foodDays(`${prevYm}-01`, monthEnd(prevYm));
  const logged = days.filter(d => d.logged && d.date <= today), plog = pdays.filter(d => d.logged);
  const tS = trendAt(addDays(from, -1)), tE = trendAt(to);
  const change = tS != null && tE != null ? tE - tS : null;
  const outAvg = out?.days ? mean(Object.values(out.days).map(d => d.output ?? null)) : null;
  const T = r.training, P = r.prev_training;
  const series = (state.model?.series || []).filter(s => s.date >= from && s.date <= to && s.trend != null);
  const counted = r.weeks.filter(w => w.mark === 'counted').length;
  const covered = r.weeks.filter(w => w.mark === 'pass').length, comeback = r.weeks.filter(w => w.mark === 'comeback').length;
  const elapsed = days.filter(d => d.date <= today).length;
  const bits = [];
  if (logged.length === elapsed && elapsed > 20) bits.push(`${logged.length} of ${elapsed} days logged`);
  if (r.records.length) bits.push(`${r.records.length} record${r.records.length === 1 ? '' : 's'}`);
  if (change != null && Math.abs(toDisplayW(change)) >= 0.3) bits.push(`trend weight ${change < 0 ? 'down' : 'up'} ${fmt1(Math.abs(toDisplayW(change)))} ${wUnit()}`);
  if (counted && counted === r.weeks.length) bits.push('every week counted');
  const sentence = bits.length ? bits.join(', ').replace(/^./, c => c.toUpperCase()) + '.' : 'Not much logged this month yet.';
  const steps = mean(days.map(d => d.ah?.steps ?? null)), psteps = mean(pdays.map(d => d.ah?.steps ?? null));
  const sleep = mean(days.map(d => d.whoop?.sleep_hours ?? null)), psleep = mean(pdays.map(d => d.whoop?.sleep_hours ?? null));
  const kc = mean(logged.map(d => d.kcal)), pkc = mean(plog.map(d => d.kcal));
  const pr = mean(logged.map(d => d.protein)), ppr = mean(plog.map(d => d.protein));
  const inch = (cm) => (imperial() ? `${fmt1(cm / 2.54)} in` : `${fmt1(cm)} cm`);
  const cmpRows = [['', MONTHS[+ym.slice(5) - 1].slice(0, 3), MONTHS[+prevYm.slice(5) - 1].slice(0, 3), 'Change']];
  if (kc && pkc) cmpRows.push(['Avg calories', fmt0(kc), fmt0(pkc), `${kc - pkc >= 0 ? '+' : '−'}${fmt0(Math.abs(kc - pkc))}`, null]);
  if (pr && ppr) cmpRows.push(['Avg protein', `${fmt0(pr)} g`, `${fmt0(ppr)} g`, `${pr - ppr >= 0 ? '+' : '−'}${fmt0(Math.abs(pr - ppr))} g`, pr >= ppr ? 'good' : 'bad']);
  if (steps && psteps) cmpRows.push(['Avg steps', fmt0(steps), fmt0(psteps), `${steps - psteps >= 0 ? '+' : '−'}${fmt0(Math.abs(steps - psteps))}`, steps >= psteps ? 'good' : 'bad']);
  if (sleep && psleep) cmpRows.push(['Avg sleep', `${fmt1(sleep)} h`, `${fmt1(psleep)} h`, `${sleep - psleep >= 0 ? '+' : '−'}${fmt0(Math.abs(sleep - psleep) * 60)} min`, sleep >= psleep ? 'good' : 'bad']);
  cmpRows.push(['Workouts', String(T.workouts), String(P.workouts), `${T.workouts - P.workouts >= 0 ? '+' : '−'}${Math.abs(T.workouts - P.workouts)}`, T.workouts >= P.workouts ? 'good' : 'bad']);
  if (r.bp.avg && r.bp.prev_avg) cmpRows.push(['Blood pressure', r.bp.avg.join('/'), r.bp.prev_avg.join('/'), `${r.bp.avg[0] - r.bp.prev_avg[0]}/${r.bp.avg[1] - r.bp.prev_avg[1]}`, r.bp.avg[0] <= r.bp.prev_avg[0] ? 'good' : 'bad']);
  if (r.waist.last != null && (r.waist.before != null || r.waist.n > 1)) { const b = r.waist.before ?? r.waist.first; cmpRows.push(['Waist', inch(r.waist.last), inch(b), `${r.waist.last - b <= 0 ? '−' : '+'}${fmt1(Math.abs(imperial() ? (r.waist.last - b) / 2.54 : r.waist.last - b))}`, r.waist.last <= b ? 'good' : 'bad']); }
  const pw = Object.entries(T.per_week);
  const wins = [];
  if (r.weeks.length) wins.push(win('flame', `Challenges: ${counted} week${counted === 1 ? '' : 's'} counted${covered ? `, ${covered} covered by a pass` : ''}${comeback ? `, ${comeback} repaired with a comeback` : ''}.`));
  if (r.milestones.length) wins.push(win('trophy', `Milestones: ${r.milestones.map(m => m.name).join(', ')}`));
  if (r.records.length) wins.push(win('trophy', `${r.records.length} record${r.records.length === 1 ? '' : 's'}: ${r.records.slice(0, 4).map(x => x.name).join(', ')}${r.records.length > 4 ? '…' : ''}`));
  const isCur = ym === today.slice(0, 7);
  root.replaceChildren(
    pageHead('Reviews', `${MONTHS[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`, [
      h('a', { class: 'icon-btn bordered', href: `#/review/month/${prevYm}`, 'aria-label': 'Previous month' }, icon('left')),
      isCur ? h('span', { class: 'icon-btn bordered', 'aria-disabled': 'true', style: { opacity: 0.4 } }, icon('right')) : h('a', { class: 'icon-btn bordered', href: `#/review/month/${shiftMonth(ym, 1)}`, 'aria-label': 'Next month' }, icon('right')),
      h('button', { class: 'btn sm', onclick: () => window.print() }, 'Print or save as PDF')]),
    h('div', { class: 'stack review' },
      periodSwitch('month'),
      h('section', { class: 'card' }, h('p', { class: 'week-sentence' }, sentence), isCur ? h('span', { class: 'small muted' }, 'This month so far.') : null),
      h('div', { class: 'tile-grid' },
        tile(change == null ? '-' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${fmt1(Math.abs(toDisplayW(change)))} ${wUnit()}`, 'Trend weight', tS && tE ? `${fmt1(toDisplayW(tS))} to ${fmt1(toDisplayW(tE))}` : ''),
        tile(String(T.workouts), 'Workouts', P.workouts ? `${T.workouts >= P.workouts ? 'up' : 'down'} from ${P.workouts}` : '', T.workouts >= P.workouts),
        tile(`${logged.length} of ${elapsed}`, 'Days logged'),
        tile(String(r.records.length), 'Records'),
        tile(`${fmt0(toDisplayW(T.volume_kg) / 1000)}k`, `Volume, ${wUnit()}`, P.volume_kg ? `${pctChange(T.volume_kg, P.volume_kg) >= 0 ? 'up' : 'down'} ${Math.abs(pctChange(T.volume_kg, P.volume_kg))}%` : '', T.volume_kg >= P.volume_kg),
        tile(outAvg == null ? '-' : fmt1(outAvg), 'Avg Output')),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-3', 'aria-label': 'Weight trend' }, h('div', { class: 'card-head' }, h('h2', null, 'Weight trend'), change != null ? h('span', { class: 'small muted' }, `${fmt1(Math.abs(toDisplayW(change)) / Math.max(1, series.length / 7))} ${wUnit()} a week`) : null),
          series.length > 1 ? chart({ n: series.length, w: 640, h: 200, lines: [{ values: series.map(s => toDisplayW(s.trend)), color: 'var(--primary)', endDot: true }],
            xLabels: [{ i: 0, text: shortDate(series[0].date).split(', ')[1] }, { i: series.length - 1, text: shortDate(series[series.length - 1].date).split(', ')[1] }], yFormat: fmt1, label: 'Trend weight this month' }) : h('p', { class: 'note' }, 'Weigh in to see the trend.')),
        h('section', { class: 'card grow-2', 'aria-label': 'Food targets by day' }, h('div', { class: 'card-head' }, h('h2', null, 'Food targets by day')), h('span', { class: 'small muted' }, 'Calories within 5% and protein hit'),
          calendar(days, from), h('div', { class: 'legend' }, h('span', null, h('i', { style: { background: 'var(--green)' } }), 'On target'), h('span', null, h('i', { style: { background: '#F2B98F' } }), 'Over'), h('span', null, h('i', { style: { background: 'var(--rule)' } }), 'Logged')))),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-3', 'aria-label': 'Calories by day' }, h('div', { class: 'card-head' }, h('h2', null, 'Calories by day'), h('span', { class: 'small muted' }, 'dashed line is the target')),
          chart({ n: days.length, w: 640, h: 180, yMin: 0, bars: [{ values: days.map(d => (d.logged && d.date <= today ? d.kcal : null)), color: 'var(--primary)', emptyColor: 'var(--rule)' }],
            lines: [{ values: days.map(d => d.t.kcal), color: 'var(--ink)', width: 2, dash: '6 4' }], xLabels: days.map((d, i) => ({ i, text: String(+d.date.slice(8)) })).filter((_, i) => i % 5 === 0), yFormat: fmt0, label: 'Calories each day this month' })),
        h('section', { class: 'card grow-2', 'aria-label': 'Compared with last month' }, h('h2', null, `${MONTHS[+ym.slice(5) - 1]} vs ${MONTHS[+prevYm.slice(5) - 1]}`), compareTable(cmpRows))),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-2', 'aria-label': 'Training' }, h('h2', null, 'Workouts by week'),
          pw.length ? chart({ n: pw.length, w: 480, h: 150, yMin: 0, bars: [{ values: pw.map(([, n]) => n), color: 'var(--primary)' }], xLabels: pw.map(([w], i) => ({ i, text: shortDate(w).split(', ')[1] })), yFormat: fmt0, label: `Workouts by week: ${pw.map(([, n]) => n).join(', ')}` }) : h('p', { class: 'note' }, 'No workouts this month.'),
          h('span', { class: 'small muted' }, `${T.cardio_sessions} cardio session${T.cardio_sessions === 1 ? '' : 's'}${T.cardio_m ? `, ${fmt1(T.cardio_m / (imperial() ? 1609.34 : 1000))} ${imperial() ? 'mi' : 'km'}` : ''}`)),
        h('section', { class: 'card grow-3', 'aria-label': 'Wins' }, h('h2', null, 'Wins'), wins.length ? h('div', { class: 'list' }, wins) : h('p', { class: 'note' }, 'Records, milestones and counted weeks show here.'))),
      r.records.length ? h('section', { class: 'card', 'aria-label': 'Records' }, h('h2', null, 'Records'), h('div', { class: 'list' }, r.records.map(x => h('div', { class: 'list-row' },
        h('div', { class: 'main' }, h('span', { class: 'title' }, x.name), h('span', { class: 'small muted' }, `${x.what}, ${shortDate(x.date).split(', ')[1]}`)))))) : null));
}

/* ---------- year ---------- */

async function renderYear(root, y) {
  root.replaceChildren(loading());
  await loadSummary();
  const today = todayISO();
  y ||= today.slice(0, 4);
  const from = `${y}-01-01`, to = `${y}-12-31` > today ? today : `${y}-12-31`;
  const r = await get('review', { from, to });
  const days = foodDays(from, to);
  const logged = days.filter(d => d.logged);
  const months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`).filter(m => `${m}-01` <= to);
  const mTrend = months.map(m => trendAt(monthEnd(m) > to ? to : monthEnd(m)));
  const first = (state.model?.series || []).find(s => s.date >= from && s.trend != null);
  const tS = first?.trend ?? null, tE = trendAt(to);
  const change = tS != null && tE != null ? tE - tS : null;
  const T = r.training;
  const byMonth = months.map(m => days.filter(d => d.date.startsWith(m) && d.logged).length);
  const best = byMonth.indexOf(Math.max(...byMonth));
  const counted = r.weeks.filter(w => w.mark === 'counted').length;
  const isCur = y === today.slice(0, 4);
  const marks = { counted: 'm', pass: 'p', comeback: 'c', missed: 'x' };
  const wk = [];
  for (let w = weekStart(from); w <= to; w = addDays(w, 7)) wk.push(r.weeks.find(x => x.week === w)?.mark || null);
  const avgP = mean(logged.map(d => d.protein)), avgF = mean(logged.map(d => d.fiber));
  const sentenceBits = [];
  if (change != null) sentenceBits.push(`${fmt1(Math.abs(toDisplayW(change)))} ${wUnit()} ${change < 0 ? 'down' : 'up'}`);
  sentenceBits.push(`${T.workouts} workouts`);
  if (r.records.length) sentenceBits.push(`${r.records.length} records standing from this year`);
  root.replaceChildren(
    pageHead('Reviews', `${y} in review`, [
      h('a', { class: 'icon-btn bordered', href: `#/review/year/${+y - 1}`, 'aria-label': 'Previous year' }, icon('left')),
      isCur ? h('span', { class: 'icon-btn bordered', 'aria-disabled': 'true', style: { opacity: 0.4 } }, icon('right')) : h('a', { class: 'icon-btn bordered', href: `#/review/year/${+y + 1}`, 'aria-label': 'Next year' }, icon('right')),
      h('button', { class: 'btn sm', onclick: () => window.print() }, 'Print or save as PDF')]),
    h('div', { class: 'stack review' },
      periodSwitch('year'),
      h('section', { class: 'card' }, isCur ? h('span', { class: 'small muted', style: { fontWeight: 600 } }, `${y} so far`) : null, h('p', { class: 'week-sentence' }, sentenceBits.join(', ').replace(/^./, c => c.toUpperCase()) + '.')),
      h('div', { class: 'tile-grid' },
        tile(fmt0(T.workouts), 'Workouts'), tile(`${fmt1(toDisplayW(T.volume_kg) / 1e6)}M`, `${wUnit()} lifted`),
        tile(fmt0(T.cardio_m / (imperial() ? 1609.34 : 1000)), imperial() ? 'Miles of cardio' : 'Km of cardio'), tile(fmt0(logged.length), 'Days logged'),
        tile(String(r.records.length), 'Records'), tile(String(r.milestones.length), 'Milestones')),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-3', 'aria-label': 'Weight by month' }, h('div', { class: 'card-head' }, h('h2', null, 'Weight by month'), change != null ? h('span', { class: 'small', style: { fontWeight: 600 } }, `${change <= 0 ? '−' : '+'}${fmt1(Math.abs(toDisplayW(change)))} ${wUnit()}`) : null),
          mTrend.filter(v => v != null).length > 1 ? chart({ n: months.length, w: 640, h: 200, lines: [{ values: mTrend.map(v => (v == null ? null : toDisplayW(v))), color: 'var(--primary)', endDot: true }],
            dots: [{ values: mTrend.map(v => (v == null ? null : toDisplayW(v))), color: 'var(--primary)' }], xLabels: months.map((m, i) => ({ i, text: MONTHS[+m.slice(5) - 1][0] })), yFormat: fmt1, label: 'Trend weight at the end of each month' }) : h('p', { class: 'note' }, 'Not enough weigh-ins.')),
        h('section', { class: 'card grow-2', 'aria-label': 'Strength' }, h('h2', null, `Strength, e1RM in ${wUnit()}`), h('span', { class: 'small muted' }, 'Start of the year to now'),
          r.lifts.length ? h('div', { class: 'list' }, r.lifts.slice(0, 5).map(l => h('a', { class: 'list-row', href: `#/train/exercise/${l.exercise_id}` }, h('div', { class: 'main' }, h('span', { class: 'title' }, l.name)),
            h('span', { class: 'small muted' }, `${liftDisplay(l.from_kg)} to `), h('b', null, liftDisplay(l.to_kg)), h('span', { class: 'small', style: { fontWeight: 600, color: l.change_kg >= 0 ? 'var(--green)' : 'var(--warn-ink)' } }, ` ${l.change_kg >= 0 ? '+' : '−'}${liftDisplay(Math.abs(l.change_kg))}`)))) : h('p', { class: 'note' }, 'Lift for a few months to see gains.'))),
      r.weeks.length ? h('section', { class: 'card', 'aria-label': 'Weeks your challenges counted' }, h('h2', null, 'Weeks your challenges counted'), h('span', { class: 'small muted' }, `${counted} of ${r.weeks.length} weeks`),
        h('div', { class: 'year-weeks', role: 'img', 'aria-label': `${counted} weeks counted` }, wk.map(m => h('span', { class: 'yw ' + (marks[m] || 'e') }))),
        h('div', { class: 'legend' }, [['Counted', 'var(--green)'], ['Pass', '#F2B98F'], ['Comeback', '#9CC3E6'], ['Missed', 'var(--field)']].map(([l, c]) => h('span', null, h('i', { style: { background: c } }), l)))) : null,
      h('div', { class: 'row' },
        h('section', { class: 'card grow-2', 'aria-label': 'Food' }, h('h2', null, 'Food'), h('div', { class: 'grid-2' },
          h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '26px' } }, avgP ? `${fmt0(avgP)} g` : '-'), h('span', { class: 'label' }, 'Avg protein')),
          h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '26px' } }, avgF ? `${fmt0(avgF)} g` : '-'), h('span', { class: 'label' }, 'Avg fiber'))),
          r.top_foods.length ? h('span', { class: 'small muted' }, `Most logged: ${r.top_foods.slice(0, 3).map(f => `${f.name} (${f.n})`).join(', ')}.`) : null),
        h('section', { class: 'card grow-3', 'aria-label': 'Health' }, h('h2', null, 'Health'), h('div', { class: 'list' },
          ...r.labs.filter(l => l.from != null).slice(0, 4).map(l => h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, l.marker), h('span', { class: 'small muted' }, `was ${l.from}`)), h('b', null, `${l.to} ${l.unit || ''}`))),
          r.bp.first && r.bp.last ? h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, 'Blood pressure'), h('span', { class: 'small muted' }, `${r.bp.first.join('/')} early in the year`)), h('b', null, r.bp.last.join('/'))) : null,
          r.rhr.first && r.rhr.last ? h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, 'Resting heart rate'), h('span', { class: 'small muted' }, `${r.rhr.first} early in the year`)), h('b', null, String(r.rhr.last))) : null))),
      h('section', { class: 'card', 'aria-label': 'Highlights' }, h('h2', null, 'Highlights'), h('div', { class: 'list' },
        byMonth.some(Boolean) ? win('trophy', `Best month for logging: ${MONTHS[+months[best].slice(5) - 1]}, ${byMonth[best]} days`) : null,
        r.weigh_in_streak > 1 ? win('flame', `Longest weigh-in streak: ${r.weigh_in_streak} days`) : null,
        r.lifts[0] && r.lifts[0].change_kg > 0 ? win('trophy', `Biggest jump: ${r.lifts[0].name} +${liftDisplay(r.lifts[0].change_kg)} ${wUnit()}`) : null,
        r.milestones.length ? win('trophy', `${r.milestones.length} milestone${r.milestones.length === 1 ? '' : 's'}: ${r.milestones.slice(-3).map(m => m.name).join(', ')}`) : null))));
}
