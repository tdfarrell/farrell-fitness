// Insights: patterns across food, activity, training and the journal. Each one says how many days it
// rests on and how much to trust it. They describe your data; they don't prove a cause. Sleep and
// recovery patterns only appear when WHOOP is turned on.
import { h, icon, fmt0, fmt1, todayISO } from '../ui.js';
import { get } from '../api.js';
import { state, loadSummary, toDisplayW, wUnit, appleOn, whoopOn, activitySource } from '../store.js';
import { pageHead, loading } from '../components.js';
import { scatter } from '../charts.js';
import { addDays } from '../tdee.js';
import { mean, correlation, compareGroups, strengthOf, STRENGTH_RANK, STRENGTH_LABEL, weekStart } from '../stats.js';
import { loadDaytime, stepFloor } from '../daytime.js';
import { renderExpenditure } from './expenditure.js';
import { renderFueling } from './fueling.js';

let span = 90;
let topic = 'all';

/** One row per day with everything the insights look at. Exported for tests. */
export function buildDays(summaryDays, extra, today) {
  // Drinks count as zero on days with nothing logged, but only once you've started using the counters.
  const firstDrink = Object.keys(extra).filter(k => extra[k].drinks).sort()[0] || null;
  return summaryDays.map(d => {
    const x = extra[d.date] || {};
    const w = d.whoop || {};
    const counted = d.date < today && d.status !== 'exclude' && (d.entries > 0 || d.status === 'fasted');
    return {
      date: d.date, weekday: new Date(d.date + 'T12:00:00Z').getUTCDay(),
      kcal: counted ? d.kcal : null, protein: counted && d.entries > 0 ? d.protein : null,
      sleep: w.sleep_hours ?? null, recovery: w.recovery ?? null, hrv: w.hrv ?? null, strain: w.strain ?? null, steps: d.ah?.steps ?? w.step_count ?? null,
      rhr: d.ah?.rhr ?? null, workouts: (x.lifts?.length || 0) + (x.cardio?.length || 0),
      lifted: !!x.lifts?.length, cardio: !!x.cardio?.length,
      mood: x.journal?.mood ?? null, energy: x.journal?.energy ?? null, stress: x.journal?.stress ?? null,
      ...(firstDrink && d.date >= firstDrink && d.date < today ? {
        alcohol: x.drinks?.alcohol || 0, caffeine: x.drinks?.caffeine || 0, lateCaffeine: x.drinks?.late_caffeine || 0, water: x.drinks?.water || 0,
      } : { alcohol: null, caffeine: null, lateCaffeine: null, water: null }),
    };
  });
}

const hm = (h0) => (h0 % 1 ? `${Math.floor(h0)}½` : String(h0));

/** Every pattern we check. Each returns null when there isn't data to look at. Exported for tests. */
export function findInsights(days) {
  const next = (i) => days[i + 1] || null;
  const out = [];
  const add = (o) => { if (o) out.push({ ...o, strength: strengthOf(o.stat) }); };

  // 1. Sleep and how much you eat that day.
  {
    const pairs = days.filter(d => d.sleep != null && d.kcal != null).map(d => [d.sleep, d.kcal]);
    const short = pairs.filter(p => p[0] < 6.5).map(p => p[1]), good = pairs.filter(p => p[0] >= 7).map(p => p[1]);
    if (pairs.length >= 5) {
      const c = correlation(pairs);
      const g = short.length >= 4 && good.length >= 4 ? compareGroups(short, good) : null;
      const diff = g ? g.diff : null;
      add({ id: 'sleep_kcal', area: 'nutrition',
        title: g && Math.abs(diff) < 40 ? 'You eat about the same after short nights as after 7 or more hours of sleep.'
          : g ? `After nights under 6½ hours of sleep, you eat about ${fmt0(Math.abs(diff))} kcal ${diff >= 0 ? 'more' : 'less'} that day than after 7 or more.`
          : c.slope != null ? `Each extra hour of sleep goes with about ${fmt0(Math.abs(c.slope))} kcal ${c.slope <= 0 ? 'less' : 'more'} eaten that day.` : 'Sleep and calories',
        detail: `${pairs.length} days with both sleep (WHOOP) and a full food log`,
        stat: { r: c.r, p: c.p, n: pairs.length }, effect: Math.abs(c.r || 0),
        chart: { type: 'scatter', points: pairs, fit: c, xFormat: (v) => `${v}h`, yFormat: fmt0, label: `Calories eaten against hours slept the night before, ${pairs.length} days` } });
    }
  }

  // 2. Lifting and next-day recovery.
  {
    const afterLift = [], afterRest = [];
    days.forEach((d, i) => { const n = next(i); if (!n || n.recovery == null) return; if (d.lifted) afterLift.push(n.recovery); else if (!d.cardio) afterRest.push(n.recovery); });
    if (afterLift.length >= 3 && afterRest.length >= 3) {
      const g = compareGroups(afterRest, afterLift);
      add({ id: 'lift_recovery', area: 'training',
        title: Math.abs(g.diff) < 2 ? 'Recovery is about the same the day after lifting as after a rest day.'
          : `Recovery is ${fmt0(Math.abs(g.diff))} points ${g.diff >= 0 ? 'higher' : 'lower'} the day after a rest day than after a lifting day.`,
        detail: `${afterLift.length} days after lifting, ${afterRest.length} after rest, recovery from WHOOP`,
        stat: { d: g.d, p: g.p, n: g.na + g.nb }, effect: Math.abs(g.d || 0) / 2,
        chart: { type: 'bars', fmt: (v) => `${fmt0(v)}%`, groups: [{ label: 'After rest', value: g.ma }, { label: 'After lifting', value: g.mb }], label: `Average next-day recovery: after rest ${fmt0(g.ma)}%, after lifting ${fmt0(g.mb)}%` } });
    }
  }

  // 3. Day strain and next-day recovery.
  {
    const pairs = []; days.forEach((d, i) => { const n = next(i); if (d.strain != null && n?.recovery != null) pairs.push([d.strain, n.recovery]); });
    if (pairs.length >= 5) {
      const c = correlation(pairs);
      add({ id: 'strain_recovery', area: 'training',
        title: Math.abs(c.slope || 0) < 0.5 ? 'Day strain has little effect on your next-day recovery.' : `Each extra point of day strain goes with ${fmt1(Math.abs(c.slope))} points ${c.slope < 0 ? 'lower' : 'higher'} recovery the next day.`,
        detail: `${pairs.length} days, WHOOP strain and recovery`, stat: { r: c.r, p: c.p, n: pairs.length }, effect: Math.abs(c.r || 0),
        chart: { type: 'scatter', points: pairs, fit: c, xFormat: fmt0, yFormat: (v) => `${fmt0(v)}%`, label: 'Next-day recovery against day strain' } });
    }
  }

  // 4. Sleep and journal mood.
  {
    const pairs = days.filter(d => d.sleep != null && d.mood != null).map(d => [d.sleep, d.mood]);
    if (pairs.length >= 5) {
      const c = correlation(pairs);
      const hi = mean(pairs.filter(p => p[0] >= 7).map(p => p[1])), lo = mean(pairs.filter(p => p[0] < 6).map(p => p[1]));
      add({ id: 'sleep_mood', area: 'consistency',
        title: hi != null && lo != null ? `Journal mood averages ${fmt1(hi)} after 7+ hours of sleep and ${fmt1(lo)} below 6.` : `More sleep goes with ${c.r >= 0 ? 'better' : 'worse'} journal mood.`,
        detail: `${pairs.length} journal entries with sleep data`, stat: { r: c.r, p: c.p, n: pairs.length }, effect: Math.abs(c.r || 0),
        chart: { type: 'scatter', points: pairs, fit: c, xFormat: (v) => `${v}h`, yFormat: fmt0, label: 'Journal mood (1 to 5) against hours slept' } });
    }
  }

  // 5. Weekends and calories.
  {
    const wkend = days.filter(d => d.kcal != null && (d.weekday === 5 || d.weekday === 6 || d.weekday === 0)).map(d => d.kcal);
    const wkday = days.filter(d => d.kcal != null && d.weekday >= 1 && d.weekday <= 4).map(d => d.kcal);
    if (wkend.length >= 3 && wkday.length >= 3) {
      const g = compareGroups(wkend, wkday);
      const sEnd = days.filter(d => d.steps != null && (d.weekday === 6 || d.weekday === 0)).map(d => d.steps), sDay = days.filter(d => d.steps != null && d.weekday >= 1 && d.weekday <= 5).map(d => d.steps);
      const stepGap = sEnd.length >= 3 && sDay.length >= 5 ? mean(sDay) - mean(sEnd) : null;
      add({ id: 'weekend_kcal', area: 'consistency', href: '#/report',
        title: Math.abs(g.diff) < 50 ? 'You eat about the same on weekends as on weekdays.'
          : stepGap != null && stepGap >= 500 ? `Weekends add about ${fmt0(Math.abs(g.diff))} kcal a day and cost ${fmt0(Math.round(stepGap / 100) * 100)} steps.`
          : `You eat about ${fmt0(Math.abs(g.diff))} kcal ${g.diff > 0 ? 'more' : 'less'} on Fridays to Sundays than Monday to Thursday.`,
        detail: `${g.na} weekend and ${g.nb} weekday days logged`, stat: { d: g.d, p: g.p, n: g.na + g.nb }, effect: Math.abs(g.d || 0) / 2,
        chart: { type: 'bars', fmt: fmt0, groups: [{ label: 'Fri to Sun', value: g.ma }, { label: 'Mon to Thu', value: g.mb }], label: `Average calories: weekends ${fmt0(g.ma)}, weekdays ${fmt0(g.mb)}` } });
    }
  }

  // 6. Steps and that night's sleep.
  {
    const lots = [], few = []; const pairs = [];
    days.forEach((d, i) => { const n = next(i); if (d.steps == null || n?.sleep == null) return; pairs.push([d.steps, n.sleep]); (d.steps >= 10000 ? lots : few).push(n.sleep); });
    if (lots.length >= 3 && few.length >= 3) {
      const g = compareGroups(lots, few);
      add({ id: 'steps_sleep', area: 'training',
        title: Math.abs(g.diff) < 0.1 ? 'Your step count makes little difference to how long you sleep.' : `On days with 10,000+ steps you sleep about ${fmt0(Math.abs(g.diff) * 60)} minutes ${g.diff > 0 ? 'longer' : 'less'} that night.`,
        detail: `${pairs.length} days with steps and the following night's sleep`, stat: { d: g.d, p: g.p, n: pairs.length }, effect: Math.abs(g.d || 0) / 2,
        chart: { type: 'bars', fmt: (v) => `${fmt1(v)}h`, groups: [{ label: '10,000+ steps', value: g.ma }, { label: 'Fewer', value: g.mb }], label: `Average sleep: ${fmt1(g.ma)} hours after 10,000+ steps, ${fmt1(g.mb)} after fewer` } });
    }
  }

  // 7. Protein and next-day recovery.
  {
    const pairs = []; days.forEach((d, i) => { const n = next(i); if (d.protein != null && n?.recovery != null) pairs.push([d.protein, n.recovery]); });
    if (pairs.length >= 5) {
      const c = correlation(pairs);
      add({ id: 'protein_recovery', area: 'nutrition',
        title: Math.abs(c.r || 0) < 0.12 ? "Protein intake doesn't show a link with next-day recovery." : `Higher-protein days are followed by ${c.r > 0 ? 'higher' : 'lower'} recovery: about ${fmt1(Math.abs(c.slope * 25))} points per 25 g.`,
        detail: `${pairs.length} logged days with next-day recovery`, stat: { r: c.r, p: c.p, n: pairs.length }, effect: Math.abs(c.r || 0),
        chart: { type: 'scatter', points: pairs, fit: c, xFormat: (v) => `${fmt0(v)}g`, yFormat: (v) => `${fmt0(v)}%`, label: 'Next-day recovery against protein eaten' } });
    }
  }

  // 8. Stress and next-morning HRV.
  {
    const pairs = []; days.forEach((d, i) => { const n = next(i); if (d.stress != null && n?.hrv != null) pairs.push([d.stress, n.hrv]); });
    if (pairs.length >= 5) {
      const c = correlation(pairs);
      add({ id: 'stress_hrv', area: 'consistency',
        title: Math.abs(c.r || 0) < 0.12 ? "Journal stress doesn't show a link with next-morning HRV." : `Each step up in journal stress goes with HRV about ${fmt0(Math.abs(c.slope))} ms ${c.slope < 0 ? 'lower' : 'higher'} the next morning.`,
        detail: `${pairs.length} journal entries with next-day HRV`, stat: { r: c.r, p: c.p, n: pairs.length }, effect: Math.abs(c.r || 0),
        chart: { type: 'scatter', points: pairs, fit: c, xFormat: fmt0, yFormat: (v) => `${fmt0(v)} ms`, label: 'Next-morning HRV against journal stress (1 to 5)' } });
    }
  }

  // 9. Lifting days and calories.
  {
    const lift = days.filter(d => d.kcal != null && d.lifted).map(d => d.kcal), rest = days.filter(d => d.kcal != null && !d.lifted && !d.cardio).map(d => d.kcal);
    if (lift.length >= 3 && rest.length >= 3) {
      const g = compareGroups(lift, rest);
      add({ id: 'lift_kcal', area: 'nutrition', href: '#/insights/fueling',
        title: Math.abs(g.diff) < 50 ? 'You eat about the same on lifting days and rest days.' : `You eat about ${fmt0(Math.abs(g.diff))} kcal ${g.diff > 0 ? 'more' : 'less'} on lifting days than on rest days.`,
        detail: `${g.na} lifting days and ${g.nb} rest days logged`, stat: { d: g.d, p: g.p, n: g.na + g.nb }, effect: Math.abs(g.d || 0) / 2,
        chart: { type: 'bars', fmt: fmt0, groups: [{ label: 'Lifting days', value: g.ma }, { label: 'Rest days', value: g.mb }], label: `Average calories: lifting days ${fmt0(g.ma)}, rest days ${fmt0(g.mb)}` } });
    }
  }

  // 10. Alcohol and next-morning HRV.
  {
    const none = [], two = [];
    days.forEach((d, i) => { const n = next(i); if (d.alcohol == null || n?.hrv == null) return; if (d.alcohol === 0) none.push(n.hrv); else if (d.alcohol >= 2) two.push(n.hrv); });
    if (two.length >= 3 && none.length >= 3) {
      const g = compareGroups(two, none);
      add({ id: 'alcohol_hrv', area: 'nutrition',
        title: Math.abs(g.diff) < 2 ? 'Next-morning HRV is about the same after 2 or more drinks as after none.'
          : `After 2 or more drinks, your HRV averages ${fmt0(Math.abs(g.diff))} ms ${g.diff < 0 ? 'lower' : 'higher'} the next morning.`,
        detail: `${two.length} nights after 2+ drinks, ${none.length} after none, HRV from WHOOP`,
        stat: { d: g.d, p: g.p, n: g.na + g.nb }, effect: Math.abs(g.d || 0) / 2,
        chart: { type: 'bars', fmt: (v) => `${fmt0(v)} ms`, groups: [{ label: '2+ drinks', value: g.ma }, { label: 'No drinks', value: g.mb }], label: `Average next-morning HRV: ${fmt0(g.ma)} ms after 2 or more drinks, ${fmt0(g.mb)} ms after none` } });
    }
  }

  // 11. Any alcohol and next-day recovery.
  {
    const none = [], some = [];
    days.forEach((d, i) => { const n = next(i); if (d.alcohol == null || n?.recovery == null) return; (d.alcohol > 0 ? some : none).push(n.recovery); });
    if (some.length >= 3 && none.length >= 3) {
      const g = compareGroups(some, none);
      add({ id: 'alcohol_recovery', area: 'nutrition',
        title: Math.abs(g.diff) < 2 ? 'Recovery is about the same the day after drinking as after a dry day.'
          : `Recovery is ${fmt0(Math.abs(g.diff))} points ${g.diff < 0 ? 'lower' : 'higher'} the day after you drink than after a dry day.`,
        detail: `${some.length} days after drinking, ${none.length} after none`,
        stat: { d: g.d, p: g.p, n: g.na + g.nb }, effect: Math.abs(g.d || 0) / 2,
        chart: { type: 'bars', fmt: (v) => `${fmt0(v)}%`, groups: [{ label: 'After drinking', value: g.ma }, { label: 'Dry days', value: g.mb }], label: `Average next-day recovery: ${fmt0(g.ma)}% after drinking, ${fmt0(g.mb)}% after none` } });
    }
  }

  // 12. Caffeine after your cut-off and that night's sleep.
  {
    const late = [], ok = [];
    days.forEach((d, i) => { const n = next(i); if (d.lateCaffeine == null || n?.sleep == null) return; (d.lateCaffeine > 0 ? late : ok).push(n.sleep); });
    if (late.length >= 3 && ok.length >= 3) {
      const g = compareGroups(late, ok);
      add({ id: 'caffeine_sleep', area: 'nutrition',
        title: Math.abs(g.diff) < 0.1 ? 'Caffeine after your cut-off makes little difference to how long you sleep.'
          : `On days with caffeine after your cut-off, you sleep about ${fmt0(Math.abs(g.diff) * 60)} minutes ${g.diff < 0 ? 'less' : 'longer'} that night.`,
        detail: `${late.length} days with late caffeine, ${ok.length} without, sleep from WHOOP`,
        stat: { d: g.d, p: g.p, n: g.na + g.nb }, effect: Math.abs(g.d || 0) / 2,
        chart: { type: 'bars', fmt: (v) => `${fmt1(v)}h`, groups: [{ label: 'Late caffeine', value: g.ma }, { label: 'None late', value: g.mb }], label: `Average sleep: ${fmt1(g.ma)} hours after late caffeine, ${fmt1(g.mb)} without` } });
    }
  }

  return out.sort((a, b) => STRENGTH_RANK[b.strength] - STRENGTH_RANK[a.strength] || b.effect - a.effect);
}

const AREA = { nutrition: 'Nutrition and activity', training: 'Fitness', consistency: 'Consistency' };
const TAG = { strong: 'Strong', moderate: 'Moderate', weak: 'Early', watch: 'Watch' };

/**
 * Everything Insights shows: the day-by-day patterns above plus the ones built on WHOOP or Apple Health,
 * the fueling and training bundle, and the expenditure model. Sorted strongest first, with
 * heads-up items (Watch) on top. Exported for Today and tests.
 */
export function computeInsights({ summaryDays, extra, daytime, model, settings, today, phase, proteinTarget, ana = null, upf = null, waist = null }) {
  const days = buildDays(summaryDays, extra || {}, today);
  const out = findInsights(days);
  const add = (o) => { if (o) out.push(o); };
  const byN = (n, strongAt = 40, modAt = 15) => (n >= strongAt ? 'strong' : n >= modAt ? 'moderate' : 'weak');
  const floor = stepFloor(settings);

  // Steps and expenditure: the hero chart. 7-day step average against the adaptive estimate.
  if (model?.series) {
    const expBy = Object.fromEntries(model.series.filter(x => x.expenditure != null).map(x => [x.date, x.expenditure]));
    const pairs = [];
    days.forEach((d, i) => {
      if (d.date >= today || expBy[d.date] == null) return;
      const win = days.slice(Math.max(0, i - 6), i + 1).map(x => x.steps).filter(v => v != null);
      if (win.length >= 5) pairs.push([mean(win), expBy[d.date]]);
    });
    if (pairs.length >= 21) {
      const c = correlation(pairs);
      const per = c.slope != null ? c.slope * 1000 : 0;
      add({ id: 'steps_expenditure', area: 'nutrition', href: '#/insights/expenditure', hero: true,
        title: Math.abs(per) < 10 ? "Your step count and expenditure haven't moved together much." : `Every 1,000 fewer daily steps has come with about ${fmt0(Math.abs(per))} kcal ${per > 0 ? 'less' : 'more'} expenditure.`,
        detail: `${pairs.length} days with steps and an expenditure estimate`, strength: strengthOf({ r: c.r, p: c.p, n: Math.round(pairs.length / 3) }), effect: Math.abs(c.r || 0),
        chart: { type: 'scatter', points: pairs, fit: c, xFormat: (v) => `${fmt0(v / 1000)}k`, yFormat: fmt0, label: 'Expenditure estimate against 7-day step average' } });
    }
  }

  // Steps slipping: the last 5 weeks against the 8 before.
  {
    const done = days.filter(d => d.date < today);
    const recent = done.slice(-35).map(d => d.steps).filter(v => v != null), before = done.slice(-91, -35).map(d => d.steps).filter(v => v != null);
    if (recent.length >= 14 && before.length >= 21) {
      const g = compareGroups(recent, before);
      if (Math.abs(g.diff) >= 600) {
        const cut = phase?.type === 'lose';
        add({ id: 'steps_slip', area: 'nutrition', href: '#/insights/expenditure',
          title: g.diff < 0 ? `Your ${cut ? 'fat-loss phase ' : ''}steps have slipped to ${fmt0(g.ma)} a day, from ${fmt0(g.mb)} ${cut ? 'before it' : 'before'}.` : `You're walking more: ${fmt0(g.ma)} steps a day, up from ${fmt0(g.mb)}.`,
          detail: `Last 5 weeks against the 8 before. Step floor set to ${fmt0(floor)}.`, strength: strengthOf({ d: g.d, p: g.p, n: g.na + g.nb }), effect: Math.abs(g.d || 0) / 2 });
      }
    }
  }

  const f = daytime?.fueling;
  // Lifting days against rest days, with carbs (replaces the calories-only version when the bundle is there).
  if (f && f.lift.days >= 5 && f.rest.days >= 5) {
    const dk = f.lift.kcal - f.rest.kcal, dc = f.lift.carbs - f.rest.carbs;
    const i = out.findIndex(x => x.id === 'lift_kcal');
    const base = i >= 0 ? out[i] : { strength: byN(f.lift.days + f.rest.days, 60, 20), effect: 0.3 };
    if (i >= 0) out.splice(i, 1);
    add({ ...base, id: 'lift_kcal', area: 'nutrition', href: '#/insights/fueling', chart: null,
      title: Math.abs(dk) < 50 ? 'You eat about the same on lifting days and rest days.' : `On lifting days you eat about ${fmt0(Math.abs(dk))} kcal${Math.abs(dc) >= 10 ? ` and ${fmt0(Math.abs(dc))} g of carbs` : ''} ${dk > 0 ? 'more' : 'less'} than on rest days.`,
      detail: `${f.lift.days} lifting days, ${f.rest.days} rest days logged.` });
  }
  if (f?.meals?.length >= 2) {
    const hit = f.meals.filter(m => m.protein >= 30);
    const low = [...f.meals].sort((a, b) => a.protein - b.protein)[0];
    const pp = f.post_protein;
    add({ id: 'protein_meals', area: 'nutrition', href: '#/insights/fueling', effect: 0.3, strength: byN(Math.min(...f.meals.map(m => m.days)), 40, 14),
      title: `${hit.length} of your ${f.meals.length} usual meals reach 30 g of protein.${low.protein < 30 ? ` ${low.meal} average${low.meal.endsWith('s') ? '' : 's'} ${fmt0(low.protein)} g.` : ''}`,
      detail: pp?.sessions ? `Protein within 2 hours after lifting on ${pp.had} of ${pp.sessions} sessions.` : 'Average protein by meal over 90 days.' });
  }
  if (f?.carbs_before) {
    const cb = f.carbs_before, others = [cb.low, cb.mid].filter(x => x.n);
    const n = cb.low.n + cb.mid.n + cb.high.n;
    if (cb.high.n >= 5 && others.reduce((a, x) => a + x.n, 0) >= 5) {
      const base = others.reduce((a, x) => a + x.pct * x.n, 0) / others.reduce((a, x) => a + x.n, 0);
      const diff = cb.high.pct - base;
      const cf = f.caffeine;
      const caffeineNote = cf.yes.n >= 5 && cf.no.n >= 5 ? (Math.abs(cf.yes.pct - cf.no.pct) < 1.5 ? ' Caffeine shows no clear effect.' : ` With caffeine they run ${fmt1(Math.abs(cf.yes.pct - cf.no.pct))}% ${cf.yes.pct > cf.no.pct ? 'heavier' : 'lighter'}.`) : '';
      add({ id: 'carbs_lift', area: 'nutrition', href: '#/insights/fueling', effect: Math.abs(diff) / 10, strength: Math.abs(diff) < 1 ? 'none' : byN(n, 60, 24),
        title: Math.abs(diff) < 1 ? 'Carbs before lifting make little difference to your top sets.' : `Top sets run about ${fmt0(Math.abs(diff))}% ${diff > 0 ? 'heavier' : 'lighter'} with 40 g+ carbs in the 3 hours before.`,
        detail: `${n} sessions with both logs.${caffeineNote}` });
    }
  }
  const dr = daytime?.drinking;
  if (dr && dr.heavy.rhr_n >= 3 && dr.light.rhr_n >= 5) {
    const d = dr.heavy.rhr - dr.light.rhr;
    const harder = dr.heavy.effort != null && dr.light.effort != null && dr.heavy.effort - dr.light.effort >= 0.4;
    add({ id: 'alcohol_rhr', area: 'nutrition', href: '#/train/progress', effect: Math.abs(d) / 10, strength: Math.abs(d) < 1.5 ? 'none' : byN(dr.heavy.rhr_n, 12, 5),
      title: Math.abs(d) < 1.5 ? 'Resting HR is about the same the day after 3+ drinks.' : `After 3+ drinks, next-day resting HR is ${fmt0(Math.abs(d))} bpm ${d > 0 ? 'higher' : 'lower'}${harder ? ' and sessions feel harder' : ''}.`,
      detail: `${dr.heavy.nights} nights with 3+ drinks.${harder ? ` Effort up ${fmt1(dr.heavy.effort - dr.light.effort)} on the 1 to 10 scale.` : ''}` });
  }

  // Fitness.
  const rhr = daytime?.rhr;
  if (rhr?.elevated) {
    const recent = rhr.days.slice(-10).map(x => x.rhr).filter(v => v != null);
    const up = Math.round(mean(recent) - rhr.normal.median);
    const st = daytime.stalled?.[0];
    add({ id: 'rhr_watch', area: 'training', href: '#/train', flag: true, strength: 'watch', effect: 1,
      title: `Resting HR is up ${up} bpm over 10 days${st ? ` while ${st.name.toLowerCase()} has stalled` : ''}.`,
      detail: 'A common sign a lighter week would help. Check again in 3 days.' });
  }
  const rel = daytime?.relative;
  if (rel?.lifts?.[0]?.change_pct != null) {
    const l = rel.lifts[0];
    const wt = rel.change_kg;
    const others = rel.lifts.slice(1).filter(x => x.change_pct != null).map(x => `${x.name} ${x.change_pct >= 0 ? '+' : '−'}${fmt0(Math.abs(x.change_pct))}%`).join(', ');
    add({ id: 'strength_relative', area: 'training', href: '#/train', effect: 0.4, strength: 'moderate',
      title: `${l.name} is ${Math.abs(l.change_pct) < 1 ? 'holding steady' : `${l.change_pct > 0 ? 'up' : 'down'} ${fmt0(Math.abs(l.change_pct))}%`} for your bodyweight${wt != null && Math.abs(wt) >= 0.5 ? ` while trend weight ${wt < 0 ? 'fell' : 'rose'} ${fmt1(Math.abs(toDisplayW(wt)))} ${wUnit()}` : ''}.`,
      detail: `${wt != null && wt < -0.5 && l.change_pct >= 0 ? 'Strength held through the cut. ' : ''}${others || 'Last 6 weeks.'}` });
  }
  const fit = daytime?.fitness;
  if (fit?.vo2?.length >= 2) {
    const a = fit.vo2[0], b = fit.vo2[fit.vo2.length - 1];
    const weeks = (new Date(b.date) - new Date(a.date)) / 604800000;
    if (weeks >= 4) {
      const cw = fit.cardio_weeks.map(x => x.minutes);
      const c0 = mean(cw.slice(0, 4)), c1 = mean(cw.slice(-5, -1));
      const d = b.value - a.value;
      add({ id: 'vo2', area: 'training', href: '#/train/progress', effect: 0.3, strength: Math.abs(d) < 0.5 ? 'none' : byN(fit.vo2.length, 12, 4),
        title: `VO2 max estimate ${Math.abs(d) < 0.5 ? 'held at' : d > 0 ? 'rose from ' + fmt0(a.value) + ' to' : 'fell from ' + fmt0(a.value) + ' to'} ${fmt0(b.value)}${c0 && c1 && Math.abs(c1 - c0) >= 15 ? ` as cardio went from ${fmt0(c0)} to ${fmt0(c1)} min a week` : ''}.`,
        detail: `${fmt0(weeks)} weeks.${appleOn() ? ' Apple Watch estimates it from outdoor walks and runs.' : ''}` });
    }
  }
  if (fit?.hrr?.length >= 8) {
    const v = fit.hrr.map(x => x.bpm);
    const a = mean(v.slice(0, 4)), b = mean(v.slice(-4));
    add({ id: 'hrr', area: 'training', href: '#/train/progress', effect: 0.25, strength: Math.abs(b - a) < 1 ? 'none' : byN(v.length, 30, 16),
      title: `Heart rate drops ${fmt0(b)} bpm in the first minute after hard sessions${Math.abs(b - a) >= 1 ? `, ${b > a ? 'up' : 'down'} from ${fmt0(a)}` : ''}.`,
      detail: `${v.length} sessions with a recovery reading.` });
  }
  const aw = daytime?.active?.weeks?.slice(0, -1).filter(w => w.minutes != null);
  if (aw?.length >= 4) {
    const hit = aw.filter(w => w.minutes >= 150).length;
    add({ id: 'active150', area: 'training', href: '#/train', effect: 0.2, strength: byN(aw.length, 8, 4),
      title: `You reached 150 active minutes in ${hit} of the last ${aw.length} weeks.`,
      detail: `Average ${fmt0(mean(aw.map(w => w.minutes)))} a week, from ${appleOn() ? 'Apple Watch exercise minutes' : 'your WHOOP workouts'}.` });
  }

  // Consistency: protein weeks and training weeks.
  if (proteinTarget) {
    const weeks = {};
    days.filter(d => d.date < weekStart(today)).forEach(d => {
      const w = weekStart(d.date);
      (weeks[w] ??= { p: 0, n: 0 });
      if (d.protein != null && d.protein >= proteinTarget - 10) weeks[w].p++;
      weeks[w].n += d.workouts || 0;
    });
    const protWeeks = Object.values(weeks).filter(w => w.p >= 5);
    if (protWeeks.length >= 4) {
      const both = protWeeks.filter(w => w.n >= 4).length;
      if (both / protWeeks.length >= 0.7) add({ id: 'protein_training', area: 'consistency', href: '#/report', effect: 0.2, strength: byN(protWeeks.length, 10, 5),
        title: 'Weeks you hit protein on 5+ days are the weeks you train 4+ times.', detail: `True in ${both} of ${protWeeks.length} such weeks.` });
    }
  }

  // Training analytics: load jumps, next steps, muscles, easy and hard, Output.
  if (ana) {
    const jump = [...ana.load.weeks].reverse().slice(0, 4).find(w => w.jump);
    if (jump) add({ id: 'load_jump', area: 'training', href: '#/train/load', flag: true, strength: 'watch', effect: 0.9,
      title: `Weekly load jumped ${jump.change_pct}% in the week of ${new Date(jump.week + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.`,
      detail: `Fine once; avoid stacking big jumps. Last week was ${ana.load.prev_week_load ? `${Math.round((ana.load.week_load / ana.load.prev_week_load - 1) * 100)}%` : 'steady'}.` });
    const nx = ana.next;
    if (nx.ready.length || nx.stalled.length) add({ id: 'next_steps', area: 'training', href: '#/train/next', effect: 0.5, strength: 'strong',
      title: nx.ready.length ? `${nx.ready.slice(0, 3).map(r => r.name).join(', ')}${nx.ready.length > 3 ? ' and more' : ''} ${nx.ready.length === 1 ? 'is' : 'are'} ready to move up.` : `${nx.stalled.map(r => r.name).join(', ')} ${nx.stalled.length === 1 ? 'has' : 'have'} stalled.`,
      detail: nx.stalled.length && nx.ready.length ? `${nx.stalled.map(r => r.name).join(', ')} ${nx.stalled.length === 1 ? 'has' : 'have'} stalled for 3+ sessions.` : 'From the top of each rep range.' });
    const main = ana.muscles.list.filter(m => ['Back', 'Chest', 'Quads', 'Glutes', 'Shoulders', 'Hamstrings', 'Biceps', 'Triceps', 'Calves'].includes(m.muscle));
    const under = main.filter(m => m.sets < 10 && m.sets > 0);
    if (main.some(m => m.sets > 0) && under.length) add({ id: 'muscles_under', area: 'training', href: '#/train/muscles', effect: 0.35, strength: 'moderate',
      title: `${under.map(m => m.muscle).join(', ')} got under 10 sets last week${under.find(m => m.days.length === 1) ? `; ${under.find(m => m.days.length === 1).muscle.toLowerCase()} only once` : ''}.`,
      detail: `Pull ${fmt0(ana.muscles.pull)} to push ${fmt0(ana.muscles.push)}. Quads ${fmt0(ana.muscles.quads)}, hamstrings ${fmt0(ana.muscles.hams)}.` });
    const E = ana.endurance, tot = E.easy + E.moderate + E.hard;
    if (tot >= 60) add({ id: 'easy_hard', area: 'training', href: '#/train/endurance', effect: 0.25, strength: 'moderate',
      title: `${Math.round((E.easy / tot) * 100)}% of cardio minutes were easy over the last 4 weeks.`,
      detail: E.pace140.length >= 2 ? `Pace at 140 bpm is ${E.pace140[E.pace140.length - 1].sec_per_km < E.pace140[0].sec_per_km ? 'faster' : 'slower'} than in ${new Date(E.pace140[0].week + 'T12:00:00').toLocaleDateString('en-US', { month: 'long' })}.` : 'From watch heart rate zones, or effort without it.' });
    const week = ana.output.slice(-8, -1);
    if (week.some(d => d.output > 0)) add({ id: 'output_week', area: 'training', href: '#/train/output', effect: 0.2, strength: 'weak',
      title: `Your Output averaged ${fmt1(week.reduce((a, d) => a + d.output, 0) / week.length)} over the last 7 days, with ${week.filter(d => d.output >= 14).length} Hard day${week.filter(d => d.output >= 14).length === 1 ? '' : 's'}${week.some(d => d.output >= 18) ? '' : ' and no All out days'}.`,
      detail: 'Output is 0 to 21, scaled to your own last 90 days.' });
  }
  if (upf?.week?.share != null) {
    const d = upf.before.share != null ? upf.week.share - upf.before.share : null;
    add({ id: 'upf', area: 'nutrition', href: '#/food/processing', effect: 0.3, strength: upf.week.coverage >= 60 ? 'moderate' : 'weak',
      title: `${upf.week.share}% of your calories this week came from ultra-processed food${d != null && Math.abs(d) >= 2 ? `, ${d < 0 ? 'down' : 'up'} from ${upf.before.share}%` : ''}.`,
      detail: upf.weekend != null && upf.weekday != null && upf.weekend - upf.weekday >= 8 ? `Weekends run about ${fmt0(upf.weekend - upf.weekday)} points higher.${upf.top[0] ? ` ${upf.top[0].name} leads.` : ''}` : upf.top[0] ? `${upf.top[0].name} adds the most.` : 'From Open Food Facts processing levels.' });
  }
  if (waist?.length && settings?.height_cm) {
    const r = waist.map(m => m.value / settings.height_cm);
    const now = r[r.length - 1], first = r[0];
    add({ id: 'whtr', area: 'nutrition', href: '#/body', effect: 0.3, strength: r.length >= 4 ? 'strong' : 'weak',
      title: `Waist to height is ${now.toFixed(2)}${r.length > 1 && Math.abs(now - first) >= 0.005 ? `, ${now < first ? 'down' : 'up'} from ${first.toFixed(2)}` : ''}. Under 0.5 is the NICE marker.`,
      detail: `${r.length} waist reading${r.length === 1 ? '' : 's'}.${now > 0.5 ? ` About ${fmt0(waist[waist.length - 1].value - settings.height_cm / 2)} cm to go.` : ''}` });
  }

  for (const o of out) o.strength ??= 'weak';
  const rank = (o) => (o.flag ? 9 : STRENGTH_RANK[o.strength] ?? 0);
  return out.sort((a, b) => rank(b) - rank(a) || (b.effect || 0) - (a.effect || 0));
}

function groupBars(c) {
  const max = Math.max(...c.groups.map(g => g.value || 0), 1);
  return h('div', { class: 'insight-bars', role: 'img', 'aria-label': c.label },
    c.groups.map((g, i) => h('div', { class: 'ib' },
      h('span', { class: 'ib-label' }, g.label),
      h('div', { class: 'ib-track' }, h('div', { class: 'ib-fill' + (i === 0 ? ' a' : ''), style: { width: `${Math.max(4, (g.value / max) * 100)}%` } })),
      h('span', { class: 'ib-val num' }, c.fmt(g.value)))));
}

export async function render(root, params = []) {
  if (params[0] === 'expenditure') return renderExpenditure(root);
  if (params[0] === 'fueling') return renderFueling(root);
  root.replaceChildren(loading());
  await loadSummary();
  const today = todayISO();
  const from = addDays(today, -span);
  const [extra, daytime, ana, upf, wm] = await Promise.all([get('insights/data', { from, to: today }), loadDaytime().catch(() => null),
    get('training/analytics').catch(() => null), get('food/processing').catch(() => null), get('measurements', { kind: 'waist' }).catch(() => ({ measurements: [] }))]);
  const all = computeInsights({ summaryDays: state.summary.days.filter(d => d.date >= from), extra: extra.days, daytime, model: state.model,
    settings: state.settings, today, phase: state.phase, proteinTarget: state.targets?.protein, ana, upf, waist: wm.measurements.filter(m => m.date >= addDays(today, -120)) });
  const real = all.filter(i => i.strength !== 'none');
  const featured = real.find(i => i.hero && i.chart) || real.find(i => i.chart) || null;
  const refresh = () => render(root);

  const tabs = h('div', { class: 'segmented big', role: 'tablist', 'aria-label': 'Period' },
    [[30, '30 days'], [90, '90 days'], [365, '1 year']].map(([d, l]) => h('button', { role: 'tab', 'aria-selected': String(span === d), onclick: () => { span = d; refresh(); } }, l)));
  const topics = h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Topic' },
    [['all', 'All'], ['nutrition', 'Nutrition'], ['training', 'Training'], ['consistency', 'Consistency']].map(([k, l]) =>
      h('button', { class: 'chip', 'aria-pressed': String(topic === k), onclick: () => { topic = k; refresh(); } }, l)));

  const featuredCard = featured && (topic === 'all' || featured.area === topic) ? h('section', { class: 'card insight-hero', 'aria-label': 'Strongest pattern' },
    h('span', { class: 'eyebrow-orange' }, featured.hero ? 'Steps and expenditure' : `Strongest pattern, ${AREA[featured.area].toLowerCase()}`),
    h('p', { class: 'hero-sentence' }, featured.title),
    featured.chart.type === 'scatter' ? scatter({ ...featured.chart, color: 'var(--on-deep-muted)', fitColor: 'var(--brand-orange)' }) : groupBars(featured.chart),
    h('span', { class: 'small on-deep-muted' }, `${featured.detail}. ${TAG[featured.strength] || ''} pattern. A pattern, not proof of cause.`),
    featured.href ? h('a', { class: 'small', href: featured.href, style: { color: 'var(--brand-orange)', fontWeight: 600 } }, 'See what changed') : null) : null;

  const tag = (i) => h('span', { class: `badge strength-${i.flag ? 'watch' : i.strength}` }, i.flag ? 'Watch' : TAG[i.strength] || STRENGTH_LABEL[i.strength]);
  const shown = real.filter(i => i !== featured && (topic === 'all' || i.area === topic));
  const section = (area) => {
    const list = shown.filter(i => i.area === area);
    if (!list.length) return null;
    return h('section', { class: 'card', 'aria-label': AREA[area], style: { gap: 0 } },
      h('h2', { style: { marginBottom: '4px' } }, AREA[area]),
      h('div', { class: 'list' }, list.map(i => i.href
        ? h('a', { class: 'insight-row linkish', href: i.href },
            h('span', { class: 'main' }, h('span', { class: 'title' }, i.title), h('span', { class: 'small muted' }, i.detail)), tag(i), icon('right', 18))
        : h('details', { class: 'insight-row' },
            h('summary', null, h('span', { class: 'main' }, h('span', { class: 'title' }, i.title), h('span', { class: 'small muted' }, i.detail)), tag(i)),
            i.chart ? h('div', { class: 'insight-chart' }, i.chart.type === 'scatter' ? scatter(i.chart) : groupBars(i.chart)) : null))));
  };
  const sections = ['nutrition', 'training', 'consistency'].map(section).filter(Boolean);
  const days = state.summary.days.filter(d => d.date >= from);

  const waiting = [
    !days.some(d => d.ah?.steps != null) ? (appleOn() ? 'Set up the Apple Health Shortcut (More > Reminders and sync) for steps, active minutes and heart rate.' : whoopOn() ? 'Connect WHOOP in Settings for steps, active minutes and heart rate.' : null) : null,
    days.filter(d => d.entries > 0).length < 21 ? 'A few weeks of food logs unlock the fueling and weekend patterns.' : null,
    !Object.values(extra.days).some(x => x.drinks) ? 'Log drinks on Today to see how alcohol lines up with resting heart rate and training.' : null,
  ].filter(Boolean);

  root.replaceChildren(
    pageHead('Patterns in your own data', 'Insights'),
    h('div', { class: 'stack', style: { maxWidth: '820px' } },
      tabs, topics, featuredCard,
      ...(sections.length || featuredCard ? sections : [h('section', { class: 'card', 'aria-label': 'No clear patterns yet' },
        h('h2', null, 'No clear patterns yet'),
        h('p', { class: 'note' }, all.length ? `Nothing stands out over the last ${span} days. That can mean your habits are steady. Try a longer period.` : 'Insights need a few weeks of food logs, Apple Health data or journal entries. Keep logging and check back.'))]),
      waiting.length ? h('section', { class: 'card dashed-card', 'aria-label': 'Waiting on more data', style: { gap: '6px' } },
        h('span', { style: { fontWeight: 600 } }, 'Waiting on more data'),
        ...waiting.map(t => h('span', { class: 'small muted' }, t))) : null,
      h('p', { class: 'note small' }, 'Ratings consider how many days a pattern rests on and how consistent it is. Strong patterns are still correlations: other things may explain them. Watch marks something worth a look now.')));
}
