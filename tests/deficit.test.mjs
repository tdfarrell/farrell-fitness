// Daily deficit: activity adjustment, warning levels, daily deficits and the projection calculator.
import assert from 'node:assert/strict';
import { activityAdjust, burnOn, levelOf, dailyDeficits, summarize, project, estimateStatus, estimateLabel, DEFICIT_DEFAULTS, KCAL_PER_KG } from '../assets/js/deficit.js';
import { addDays } from '../assets/js/tdee.js';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const today = '2026-03-01';
const mk = (len, f) => Array.from({ length: len }, (_, i) => f(addDays(today, i - len + 1), i - len + 1));

// Usual 500 active kcal; the last 7 days 800 → +300.
let days = mk(40, (d, back) => ({ date: d, kcal: 2000, entries: 3, ah: { active_kcal: back >= -7 && back < 0 ? 800 : 500 } }));
let a = activityAdjust(days, today);
ok(a.enough && a.week === 800 && a.adj === Math.round((800 - (7 * 800 + 21 * 500) / 28) / 10) * 10, 'a busier week raises burn by the difference from your usual');
// One hard day moves it a seventh as much.
days = mk(40, (d, back) => ({ date: d, kcal: 2000, entries: 3, ah: { active_kcal: back === -1 ? 1200 : 500 } }));
a = activityAdjust(days, today);
ok(Math.abs(a.adj - Math.round((700 / 7 - 700 / 28) / 10) * 10) <= 10, 'a single hard day counts as part of the week');
ok(!activityAdjust(mk(40, (d) => ({ date: d, ah: { active_kcal: null } })), today).enough, 'no WHOOP data, no adjustment');
days = mk(40, (d, back) => ({ date: d, ah: { active_kcal: back >= -7 ? 5000 : 0 } }));
ok(activityAdjust(days, today).adj === 600, 'the adjustment is capped at 600');

// Burn uses the estimate from the day before.
const model = { expenditure: 2700, series: [{ date: addDays(today, -2), expenditure: 2600 }, { date: addDays(today, -1), expenditure: 2620 }, { date: today, expenditure: 2650 }] };
const flat = mk(40, (d) => ({ date: d, kcal: 2000, entries: 3, ah: { active_kcal: 500 } }));
ok(burnOn(model, flat, today).burn === 2620, 'burn starts from the estimate as of yesterday');
ok(burnOn(model, days, today, false).adj === 0, 'the adjustment can be turned off');

// Levels.
const s = { ...DEFICIT_DEFAULTS };
ok(levelOf(1600, 2280, 2840, s) === 'ok' && levelOf(1800, 2280, 2840, s) === 'near' && levelOf(2400, 2280, 2840, s) === 'over' && levelOf(2900, 2280, 2840, s) === 'overburn', 'ok, near (within 500 by default), over target, over burn');
ok(levelOf(2100, 2280, 2840, { ...s, warn_mode: 'pct', warn_pct: 10 }) === 'near' && levelOf(2000, 2280, 2840, { ...s, warn_mode: 'pct', warn_pct: 10 }) === 'ok', 'warn within a percent of target');
ok(levelOf(2900, 2280, 2840, { ...s, over_burn: false }) === 'over', 'the over-burn state can be turned off');

// Daily deficits: skip unlogged and left-out days, count fasted as 0, today so far.
const dd = [
  { date: addDays(today, -3), kcal: 2100, entries: 4 }, { date: addDays(today, -2), kcal: 0, entries: 0 },
  { date: addDays(today, -1), kcal: 0, entries: 0, status: 'fasted' }, { date: today, kcal: 900, entries: 2 },
];
const list = dailyDeficits({ expenditure: 2500, series: [] }, dd, today, addDays(today, -6), false);
ok(list.length === 3 && list[0].deficit === 400 && list[1].deficit === 2500 && list[2].today && list[2].deficit === 1600, 'deficits for logged days, fasted as 0, today so far');
const empty = dailyDeficits({ expenditure: 2500, series: [] }, [...dd.slice(0, 3), { date: today, kcal: 0, entries: 0 }], today, addDays(today, -6), false);
ok(empty.length === 2 && !empty.some(d => d.today), 'today stays out until something is logged');
ok(dailyDeficits({ expenditure: 2500, series: [] }, [{ date: today, kcal: 0, entries: 0, status: 'fasted' }], today, today, false)[0]?.deficit === 2500, 'a fasted today counts');
const sm = summarize(list);
ok(sm.total === 4500 && sm.avg === 1500 && Math.abs(sm.kg - 4500 / KCAL_PER_KG) < 1e-9, 'totals, average and fat worth');

// Projection.
const p = project({ startKg: 85, deficit: 500, days: 90, goalKg: 78 });
ok(p.series.length === 91 && p.endKg < 85 - 0.8 * 500 * 90 / KCAL_PER_KG && p.endKg > 85 - 500 * 90 / KCAL_PER_KG, 'loses a little less than a straight line, as burn falls');
ok(p.goalDay > 90 && p.goalDay < 600, 'finds the day the goal is reached');
ok(project({ startKg: 85, deficit: 0, days: 90, goalKg: 80 }).goalDay === null, 'no deficit, no goal date');
ok(project({ startKg: 85, deficit: 1000, days: 30 }).weeklyPct > 1, 'flags losing faster than 1% a week');
// Still-learning label.
const ser = (nDays, readings, conf = 1) => Array.from({ length: nDays }, (_, i) => ({ date: addDays(today, i - nDays + 1), weight: 85, intake: 2000, reading: i >= nDays - readings ? 2600 : null, confidence: i >= nDays - readings ? conf : 0 }));
let st = estimateStatus({ series: ser(5, 0) }, { height_cm: 180 }, today);
ok(st.phase === 'start' && st.day === 5 && st.source === 'formula' && st.missing.includes('birth year') && !st.missing.includes('height'), 'day 5: still the formula, with the About you gaps');
ok(estimateLabel(st).tag === 'Estimate · day 5 of 21', 'labelled day 5 of 21');
ok(estimateStatus({ series: ser(5, 0) }, { height_cm: 180, birth_year: 1985 }, today, ['height_cm']).missing.join() === 'height', 'fields never saved count as guessed, even with defaults filled in');
ok(estimateStatus({ series: ser(5, 0) }, { initial_expenditure: 2700 }, today).missing.length === 0, 'your own starting number has no gaps');
st = estimateStatus({ series: ser(30, 10) }, {}, today);
ok(st.phase === 'learning' && Math.abs(st.share - (1 - 0.85 ** 10)) < 1e-9 && /80% your data/.test(estimateLabel(st).tag), 'after 10 full readings about 80% is yours');
ok(estimateStatus({ series: ser(60, 20) }, {}, today) === null, 'no label once it is about 90% yours');
console.log(`All ${n} deficit checks passed`);
