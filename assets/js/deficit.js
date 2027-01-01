// Daily deficit: burn = the weight-based expenditure estimate (tdee.js) plus how much more or less active the last
// 7 days were than your usual (WHOOP active calories, 7-day average against 28 days), so one hard day moves it
// about a seventh as much. Targets never change with it; only the deficit you see does.
// Pure functions; the screens are in views/deficit.js.
import { addDays, intakeFor, WINDOW, EXP_SMOOTH } from './tdee.js';

export const KCAL_PER_KG = 7700;          // ≈ 3,500 kcal per lb
export const KCAL_PER_KG_LOST = 20;       // a lighter body burns about this much less a day per kg
const ADJ_CAP = 600;

export const DEFICIT_DEFAULTS = { warn_mode: 'kcal', warn_kcal: 500, warn_pct: 10, before_log: true, over_burn: true, show_today: true, show_food: true, adjust: true };
export const deficitSettings = (s) => ({ ...DEFICIT_DEFAULTS, ...(s?.deficit || {}) });

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/**
 * How much the 7 days before `date` differ in activity from the 28 days before it, in kcal a day.
 * days: summary days with `ah.active_kcal`. Needs 4 of 7 and 10 of 28 days with data; otherwise 0.
 */
export function activityAdjust(days, date) {
  const by = new Map(days.map(d => [d.date, d.ah?.active_kcal]));
  const pick = (n) => { const out = []; for (let i = 1; i <= n; i++) { const v = by.get(addDays(date, -i)); if (v != null && v >= 0) out.push(v); } return out; };
  const w = pick(7), m = pick(28);
  if (w.length < 4 || m.length < 10) return { adj: 0, week: mean(w), usual: mean(m), enough: false };
  const adj = Math.max(-ADJ_CAP, Math.min(ADJ_CAP, mean(w) - mean(m)));
  return { adj: Math.round(adj / 10) * 10, week: Math.round(mean(w)), usual: Math.round(mean(m)), enough: true };
}

/** Burn for a day: the estimate as of the day before, plus the activity adjustment (when on). */
export function burnOn(model, days, date, adjust = true) {
  const s = model.series;
  let base = null;
  for (let i = s.length - 1; i >= 0; i--) if (s[i].date < date && s[i].expenditure != null) { base = s[i].expenditure; break; }
  base = Math.round(base ?? model.expenditure);
  const a = adjust ? activityAdjust(days, date) : { adj: 0, enough: false };
  return { base, adj: a.adj, burn: base + a.adj, act: a };
}

/** Warning level for eaten against target and burn: ok, near, over (target) or overburn. */
export function levelOf(eaten, target, burn, set) {
  const within = set.warn_mode === 'pct' ? target * (set.warn_pct / 100) : set.warn_kcal;
  if (set.over_burn && eaten > burn) return 'overburn';
  if (eaten > target) return 'over';
  if (eaten >= target - within) return 'near';
  return 'ok';
}

/**
 * Daily deficits for logged days (today included as "so far"): [{date, burn, eaten, deficit, today}].
 * Days that aren't logged (or are left out) are skipped, today included until something is logged.
 */
export function dailyDeficits(model, days, today, from, adjust = true) {
  const out = [];
  for (const d of days) {
    if (d.date < from || d.date > today) continue;
    // Today counts only once something is logged (or it's marked fasted).
    const eaten = d.date === today ? (d.status === 'exclude' || (!(d.entries > 0) && d.status !== 'fasted') ? null : d.kcal || 0) : intakeFor(d, today);
    if (eaten == null) continue;
    const b = burnOn(model, days, d.date, adjust);
    out.push({ date: d.date, burn: b.burn, eaten: Math.round(eaten), deficit: Math.round(b.burn - eaten), today: d.date === today });
  }
  return out;
}

/** Totals for a list of daily deficits: total, average a day, surplus days, and fat that much deficit is worth (kg). */
export function summarize(list) {
  const total = list.reduce((a, d) => a + d.deficit, 0);
  return { total, avg: list.length ? Math.round(total / list.length) : null, days: list.length, surplus: list.filter(d => d.deficit < 0).length, kg: total / KCAL_PER_KG };
}

/**
 * Where a steady deficit leads. startKg, deficit a day, days; goalKg optional. The deficit shrinks by
 * KCAL_PER_KG_LOST a day for each kg lost, since a lighter body burns less (eating the same).
 * Returns { series: [kg each day], endKg, goalDay (days to goal or null within 3 years), weeklyPct (first week, % of body weight) }.
 */
export function project({ startKg, deficit, days, goalKg = null }) {
  const series = [startKg];
  let kg = startKg, goalDay = null;
  const lim = Math.max(days, 3 * 365);
  for (let d = 1; d <= lim; d++) {
    const eff = Math.max(0, deficit - (startKg - kg) * KCAL_PER_KG_LOST);
    kg -= eff / KCAL_PER_KG;
    if (d <= days) series.push(kg);
    if (goalDay == null && goalKg != null && goalKg < startKg && kg <= goalKg) goalDay = d;
    if (d >= days && (goalDay != null || goalKg == null || goalKg >= startKg || eff <= 0)) break;
  }
  return { series, endKg: series[series.length - 1], goalDay, weeklyPct: (deficit * 7 / KCAL_PER_KG) / startKg * 100 };
}

/**
 * How much of the expenditure estimate is still the starting guess. Returns null once it's about 90% your own
 * data; otherwise { phase: 'start' | 'learning', source: 'formula' | 'yours', day, of, share (0–1 your data),
 * missing: About you fields the formula is filling with defaults }.
 */
export function estimateStatus(model, settings, today, aboutMissing = null) {
  const series = model?.series || [];
  const first = series.find(s => s.weight != null || s.intake != null);
  let keep = 1;
  for (const s of series) if (s.reading != null) keep *= 1 - EXP_SMOOTH * (s.confidence || 0);
  const share = 1 - keep;
  if (first && share >= 0.9) return null;
  const day = first ? Math.max(1, Math.round((Date.parse(today) - Date.parse(first.date)) / 86400000) + 1) : 0;
  const yours = !!Number(settings?.initial_expenditure);
  // Fields the server filled with defaults (aboutMissing from the summary), or empty ones when that isn't known.
  const names = { height_cm: 'height', birth_year: 'birth year', sex: 'sex', activity: 'activity level' };
  const missing = yours ? [] : Object.keys(names).filter(k => (aboutMissing ? aboutMissing.includes(k) : !settings?.[k])).map(k => names[k]);
  if (!first || !series.some(s => s.reading != null)) return { phase: 'start', source: yours ? 'yours' : 'formula', day, of: WINDOW, share: 0, missing };
  return { phase: 'learning', source: yours ? 'yours' : 'formula', day, of: WINDOW, share, missing };
}

/** The label for estimateStatus: a short tag and a sentence. */
export function estimateLabel(st) {
  if (!st) return null;
  const from = st.source === 'yours' ? 'your starting number' : 'a formula';
  if (st.phase === 'start') {
    const tag = st.day ? `Estimate · day ${Math.min(st.day, st.of)} of ${st.of}` : 'Estimate · no data yet';
    const when = st.day >= st.of ? 'Your own data starts counting once 7 days are logged and you have 6 weigh-ins in the last 3 weeks.'
      : `Your own data starts counting on day ${st.of}, with 7 logged days and 6 weigh-ins.`;
    return { tag, text: `Burn is still ${from}, not your data. ${when}${st.missing.length ? ` The formula is guessing your ${st.missing.length > 1 ? `${st.missing.slice(0, -1).join(', ')} and ${st.missing[st.missing.length - 1]}` : st.missing[0]}; add ${st.missing.length > 1 ? 'them' : 'it'} in Settings > About you.` : ''}` };
  }
  const pct = Math.round(st.share * 100);
  return { tag: `Learning · ${pct}% your data`, text: `Burn is moving from ${from} to your own data: about ${pct}% of it is yours so far. It settles after about 5 to 6 weeks of logging and weigh-ins.` };
}
