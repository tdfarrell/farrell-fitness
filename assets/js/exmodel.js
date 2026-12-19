// The exercise model: categories, what each set records, how load is given, equipment, muscles and
// sides, plus the helpers the logger, editor, records and analytics share. Mirrors api/lib/db.php.
import { imperial, liftDisplay, fromDisplayW, wUnit, state } from './store.js';
import { fmtHold, parseHold } from './hold.js';

export const CATEGORIES = ['Strength', 'Bodyweight', 'Plyometric', 'Olympic', 'Core', 'Carry', 'Conditioning', 'Agility', 'Combat', 'Mobility'];
export const MEASURES = [
  ['reps', 'Reps', 'pull-up'], ['time', 'Time', 'plank'], ['distance', 'Distance', 'sled'],
  ['calories', 'Calories', 'rower'], ['height', 'Height', 'box jump'], ['rounds', 'Rounds', 'boxing'],
];
export const LOAD_TYPES = [
  ['external', 'External weight', 'Barbell, dumbbell, kettlebell, cable'],
  ['bodyweight', 'Bodyweight', 'Your trend weight × bodyweight share'],
  ['bw_plus', 'Bodyweight + added', 'Vest or dip belt, logged per set'],
  ['assisted', 'Assisted', 'Machine or band takes weight off'],
  ['band', 'Band', 'Pick from your bands'],
  ['machine', 'Machine level', 'Pin or stack number'],
  ['none', 'No load', 'Conditioning, agility, rounds'],
];
export const LOAD_NAME = Object.fromEntries(LOAD_TYPES.map(([k, n]) => [k, n]));
export const EQUIPMENT_ALL = ['Barbell', 'Dumbbell', 'Kettlebell', 'EZ bar', 'Trap bar', 'Smith machine', 'Machine', 'Cable', 'Resistance band', 'Mini band',
  'Suspension trainer', 'Pull-up bar', 'Dip station', 'Rings', 'Weight vest', 'Dip belt', 'Bench', 'Plyo box', 'Medicine ball', 'Slam ball', 'Sandbag', 'Weight plate',
  'Sled', 'Battle ropes', 'Jump rope', 'Agility ladder', 'Cones', 'Hurdles', 'Heavy bag', 'Landmine', 'Bodyweight', 'Foam roller', 'Other'];
export const EQUIPMENT_COMMON = ['Barbell', 'Dumbbell', 'Kettlebell', 'Machine', 'Cable', 'Resistance band', 'Pull-up bar', 'Weight vest', 'Dip station', 'Suspension trainer', 'Sled', 'Plyo box'];
export const MUSCLES = ['Chest', 'Back', 'Shoulders', 'Rear delts', 'Traps', 'Biceps', 'Triceps', 'Forearms', 'Core', 'Quads', 'Hamstrings', 'Glutes', 'Adductors', 'Calves', 'Full body'];
export const SIDES = [['both', 'Both at once'], ['each', 'Each side'], ['alternating', 'Alternating']];
/** Older type field for each category; only Strength and Olympic count toward weight volume. */
export const CATEGORY_KIND = { Strength: 'lift', Bodyweight: 'other', Plyometric: 'plyo', Olympic: 'olympic', Core: 'core', Carry: 'carry', Conditioning: 'other', Agility: 'other', Combat: 'other', Mobility: 'mobility' };

export const measuresOf = (ex) => (ex?.measures?.length ? ex.measures : [ex?.measure === 'time' ? 'time' : 'reps']);
export const loadOf = (ex) => ex?.load_type || 'external';

/**
 * Which card the logger uses: 'reps' (weight and reps, the classic card), 'timed' (holds with the timer)
 * or 'generic' (any other mix of load and measures).
 */
export function cardType(ex) {
  const m = measuresOf(ex), load = loadOf(ex);
  if (m.length === 1 && m[0] === 'time' && ['bodyweight', 'bw_plus', 'external', 'none'].includes(load)) return 'timed';
  if (m.length === 1 && m[0] === 'reps' && load === 'external') return 'reps';
  return 'generic';
}

/** Height is entered in inches when you use pounds; distance in metres either way (sleds, carries, jumps). */
export const heightUnit = () => (imperial() ? 'in' : 'cm');
export const toHeight = (cm) => (cm == null ? null : imperial() ? Math.round((cm / 2.54) * 10) / 10 : Math.round(cm * 10) / 10);
export const fromHeight = (v) => (v === '' || v == null || Number.isNaN(+v) ? null : imperial() ? +v * 2.54 : +v);

/** The load column for a load type: [key, header, aria label]. Null when there's nothing to enter. */
export function loadColumn(ex) {
  switch (loadOf(ex)) {
    case 'external': return ['weight', wUnit(), `weight in ${wUnit()}`];
    case 'bw_plus': return ['weight', `+${wUnit()}`, `added weight in ${wUnit()}`];
    case 'assisted': return ['weight', `Assist ${wUnit()}`, `assistance in ${wUnit()}`];
    case 'band': return ['band', 'Band', 'band'];
    case 'machine': return ['level', 'Level', 'machine level'];
    default: return null;
  }
}
/** Columns for each measure: [key, header, input mode, aria]. */
export function measureColumn(m) {
  return {
    reps: ['reps', 'Reps', 'numeric', 'reps'], time: ['time', 'Time', 'numeric', 'time, minutes and seconds'],
    distance: ['distance', 'Metres', 'decimal', 'distance in metres'], calories: ['kcal', 'Cal', 'numeric', 'calories'],
    height: ['height', `Height ${heightUnit()}`, 'decimal', `height in ${heightUnit()}`], rounds: ['rounds', 'Rounds', 'numeric', 'rounds'],
  }[m];
}

/** A logger row (display units) as an API set. */
export function rowToSet(ex, s) {
  const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));
  const out = { reps: null, weight_kg: null, duration_s: null, distance_m: null, kcal: null, height_cm: null, band: null, level: null, rounds: null };
  const load = loadOf(ex);
  if (['external', 'bw_plus', 'assisted'].includes(load) && s.weight !== '' && s.weight != null) out.weight_kg = fromDisplayW(num(s.weight));
  if (load === 'band') out.band = s.band || null;
  if (load === 'machine') out.level = num(s.level);
  for (const m of measuresOf(ex)) {
    if (m === 'reps') out.reps = num(s.reps) == null ? null : Math.round(num(s.reps));
    if (m === 'time') out.duration_s = parseHold(s.time);
    if (m === 'distance') out.distance_m = num(s.distance);
    if (m === 'calories') out.kcal = num(s.kcal);
    if (m === 'height') out.height_cm = fromHeight(num(s.height));
    if (m === 'rounds') out.rounds = num(s.rounds) == null ? null : Math.round(num(s.rounds));
  }
  return out;
}
/** Has the row got what its exercise records? */
export function rowFilled(ex, s) {
  const set = rowToSet(ex, s);
  return measuresOf(ex).every(m => ({ reps: set.reps, time: set.duration_s, distance: set.distance_m, calories: set.kcal, height: set.height_cm, rounds: set.rounds })[m] != null);
}

/** A saved set in display units, as placeholders for the next session. */
export function setToRow(set) {
  return {
    weight: set.weight_kg == null ? '' : liftDisplay(set.weight_kg), reps: set.reps == null ? '' : String(set.reps), time: set.duration_s ? fmtHold(set.duration_s) : '',
    distance: set.distance_m == null ? '' : String(set.distance_m), kcal: set.kcal == null ? '' : String(set.kcal), height: set.height_cm == null ? '' : String(toHeight(set.height_cm)),
    band: set.band || '', level: set.level == null ? '' : String(set.level), rounds: set.rounds == null ? '' : String(set.rounds),
  };
}

/** "20 kg × 8", "Black × 15", "81 cm × 5", "20 m in 0:21 at 80 kg", "12 cal". */
export function setText(ex, s) {
  const bits = [];
  const load = loadOf(ex);
  const kg = s.weight_kg ? `${liftDisplay(s.weight_kg)} ${wUnit()}` : null;
  if (load === 'external' && kg) bits.push(kg);
  if (load === 'bw_plus') bits.push(kg ? `BW +${kg.replace(` ${wUnit()}`, '')}` : 'BW');
  if (load === 'assisted' && kg) bits.push(`${kg} assist`);
  if (load === 'band' && s.band) bits.push(s.band);
  if (load === 'machine' && s.level != null) bits.push(`level ${s.level}`);
  const m = [];
  if (s.height_cm) m.push(`${toHeight(s.height_cm)} ${heightUnit()}`);
  if (s.distance_m) m.push(`${s.distance_m} m`);
  if (s.kcal) m.push(`${Math.round(s.kcal)} cal`);
  if (s.rounds) m.push(`${s.rounds} round${s.rounds === 1 ? '' : 's'}`);
  if (s.duration_s) m.push(s.distance_m ? `in ${fmtHold(s.duration_s)}` : fmtHold(s.duration_s));
  if (s.reps) m.push(`${s.reps} rep${s.reps === 1 ? '' : 's'}`);
  const main = m.join(' ');
  return bits.length && main ? `${bits.join(' ')} × ${main}` : bits.join(' ') || main || '-';
}

/** Your bands, lightest first within each kind. */
export function bands() {
  return (state.settings?.bands || []).slice();
}
/** What a band (or "Black + Red") counts as, in kg. Mirrors band_kg() on the server. */
export function bandKg(text) {
  if (!text) return null;
  const by = Object.fromEntries(bands().map(b => [b.name.toLowerCase(), (b.lo_kg + b.hi_kg) / 2]));
  let sum = 0, found = false;
  for (const p of String(text).split(/\s*\+\s*/)) { const v = by[p.trim().toLowerCase()]; if (v != null) { sum += v; found = true; } }
  return found ? sum : null;
}
