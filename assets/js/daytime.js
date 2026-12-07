// Daytime data from WHOOP or Apple Health (steps, active energy, exercise minutes, resting heart rate) and
// the patterns built on it. The server bundle (insights/daytime) is cached for a few minutes.
import { get } from './api.js';
import { state } from './store.js';
import { mean } from './stats.js';

let cache = null;

/** Fueling, the day after drinking, resting HR, stalled lifts, strength for weight, active minutes, fitness markers. */
export async function loadDaytime(force = false) {
  if (!force && cache && Date.now() - cache.at < 5 * 60000 && !state.stale) return cache.data;
  const data = await get('insights/daytime');
  cache = { at: Date.now(), data };
  return data;
}
export function dropDaytime() { cache = null; }

/** The step floor: your own, or by age (9,000 under 60, 7,000 from 60). Mirrors step_floor() on the server. */
export function stepFloor(settings) {
  if (settings?.step_floor) return settings.step_floor;
  const age = new Date().getFullYear() - (settings?.birth_year || 1985);
  return age >= 60 ? 7000 : 9000;
}

/** Age-based range the research points to, for the step floor screen. */
export function stepRange(settings) {
  const age = new Date().getFullYear() - (settings?.birth_year || 1985);
  return age >= 60 ? { lo: 6000, hi: 8000, over60: true } : { lo: 8000, hi: 10000, over60: false };
}

/** Mean steps over the n finished days before `endIdx` (today excluded). Null without Apple Health data. */
export function stepAverage(days, n = 7, endIdx = days.length - 1) {
  return mean(days.slice(Math.max(0, endIdx - n), endIdx).map(d => d.ah?.steps ?? null));
}

/** Weekly averages of daily steps, Monday-based weeks, for the last `weeks` weeks. */
export function weeklySteps(days, weeks = 12) {
  const out = [];
  const last = days[days.length - 1]?.date;
  if (!last) return out;
  const dow = (new Date(last + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const endIdx = days.length - 1 - dow; // index of this week's Monday
  for (let k = weeks - 1; k >= 0; k--) {
    const start = endIdx - k * 7;
    const slice = days.slice(Math.max(0, start), start + 7);
    out.push({ week: slice[0]?.date, steps: mean(slice.map(d => d.ah?.steps ?? null)) });
  }
  return out;
}

export const hasHealth = (days) => days.some(d => d.ah && (d.ah.steps != null || d.ah.rhr != null));
