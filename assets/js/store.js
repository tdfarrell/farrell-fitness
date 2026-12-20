// Shared app state: settings, the daily summary and the expenditure model built from it.
import { get } from './api.js';
import { computeModel, currentTargets, checkinStatus } from './tdee.js';
import { todayISO } from './ui.js';
import { resolvePhases, phaseOn, proposeTargets } from './phases.js';
import { setLiftDays, dayAdjusted } from './stats.js';

export const state = {
  user: null,
  settings: null,
  summary: null,
  model: null,
  targets: null,
  checkin: null,
  phases: [],
  phase: null,
  stale: true,
};

export function markStale() { state.stale = true; }
/** WHOOP is switched off on the server unless config turns it on; everything WHOOP hides while it's off. */
export const whoopOn = () => !!state.summary?.whoop?.enabled;
/** Apple Health (the iPhone Shortcut) is switched off on the server unless turned back on there. */
export const appleOn = () => !!state.summary?.apple_health?.enabled;
/** Where steps, active energy and resting heart rate come from: 'WHOOP', 'Apple Health' or null. */
export const activitySource = () => (appleOn() ? 'Apple Health' : whoopOn() ? 'WHOOP' : null);

export async function loadSummary(force = false) {
  if (!force && !state.stale && state.summary) return state;
  const today = todayISO();
  const from = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  const s = await get('summary', { from, to: today });
  state.summary = s;
  state.settings = s.settings;
  state.model = computeModel(s.days, s.settings, today);
  state.phases = resolvePhases(s.settings.phases, { series: state.model.series, trendKg: state.model.trendKg, expenditure: state.model.expenditure, checkins: s.checkins, today });
  state.phase = phaseOn(state.phases, today);
  state.targets = currentTargets(state.model, s.settings, s.checkins, today);
  if (state.targets.source === 'estimate') state.targets = { ...proposeTargets(state.model, s.settings, s.checkins, today, state.phases), source: 'estimate' };
  setLiftDays(s.lift_days);
  state.baseTargets = state.targets;
  state.targets = dayAdjusted(state.targets, today, s.settings);
  state.checkin = checkinStatus(s.checkins, s.settings, today);
  // A new phase starting makes a check-in due, so targets move with the plan.
  const ph = state.phase;
  if (ph && s.settings.program !== 'manual' && s.checkins[0] && s.checkins[0].date < ph.start && s.checkins[0].detail?.phase_id !== ph.id) {
    state.checkin = { ...state.checkin, due: true, phaseStarted: ph };
  }
  state.stale = false;
  applyTheme();
  return state;
}

/** Trend weight (kg) on or before a date, from the weight model. */
export function trendKgOn(date) {
  const ser = state.model?.series || [];
  let t = null;
  for (const x of ser) { if (x.date > date) break; if (x.trend != null) t = x.trend; }
  return t;
}

export function applyTheme() {
  if (!state.settings) return;
  const t = state.settings.theme || 'system';
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('ff_theme', t); } catch {}
}

/* ---------- units ---------- */
const LB = 2.20462;
export const imperial = () => (state.settings?.units || 'imperial') === 'imperial';
export const wUnit = () => (imperial() ? 'lb' : 'kg');
export const toDisplayW = (kg) => (kg == null ? null : imperial() ? kg * LB : kg);
export const fromDisplayW = (v) => (v == null || v === '' ? null : imperial() ? Number(v) / LB : Number(v));
export const fmtW = (kg, digits = 1) => (kg == null ? '-' : toDisplayW(kg).toFixed(digits));
// Strength numbers are shown to the nearest 0.5 lb / 0.25 kg.
export const liftDisplay = (kg) => {
  if (kg == null) return '';
  const v = toDisplayW(kg);
  return imperial() ? String(Math.round(v * 2) / 2) : String(Math.round(v * 4) / 4);
};
