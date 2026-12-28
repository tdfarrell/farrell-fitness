<?php
// Output: one 0 to 21 number for how hard a day or a workout was, plus the training analytics built on
// the same data: session load, monotony and weekly stress, sets per muscle, effort spread, next steps,
// easy against hard cardio, aerobic efficiency and heart rate drift.
//
// Load for a workout = heart load + muscle load.
//   Heart: Banister TRIMP on heart rate reserve, minute by minute from Apple Health:
//          minutes × HRr × 0.64 e^(1.92 HRr)  (0.86 and 1.67 for women).
//   Muscle: each working set adds 2.2 × intensity × closeness to failure × muscle-mass factor;
//          plyometrics add foot contacts.
//          With WHOOP instead of Apple Health there are no minute readings: the WHOOP workout at the same
//          time gives minutes in each heart rate zone, and each zone counts at its middle.
//          WHOOP workouts not logged in the app count on their own.
//   Heart rate runs high for the work done when lifting, and the sets are counted too, so with sets logged
//          60% of the heart load counts, trimmed further for a session effort under 8 (effort 5: 80% of that).
//   Without heart rate (or when a medication blunts it): session effort × minutes × 0.15.
// Day load = the day's workouts + everyday movement (active energy outside workouts × 0.035).
// Output = 21 × (1 − e^(−load / K)), with K set so your own hard days (the 90th percentile of the
// last 90 days) land near 17. K never drops below its starting value: a run of light weeks doesn't turn
// an easy session into a hard one. Bands: Light 0–9, Moderate 10–13, Hard 14–17, All out 18–21.

const OUTPUT_MAX = 21;
const OUTPUT_K_DEFAULT = 60;
const OUTPUT_K_MAX = 200;
// Lifting: heart load and muscle load describe the same work, so each counts in part. Together they put a normal
// session (effort 6 to 7) between Moderate and Hard, a hard one (9) at the top of Hard, and only a maximal one in All out.
const LIFT_HEART_SHARE = 0.6;
const MUSCLE_PER_SET = 2.2;

function output_band(float $o): string { return $o < 10 ? 'Light' : ($o < 14 ? 'Moderate' : ($o < 18 ? 'Hard' : 'All out')); }
function output_of(float $load, float $k): float { return round(OUTPUT_MAX * (1 - exp(-max(0, $load) / max(1, $k))), 1); }

/** Heart rate minutes over a window, filling gaps of up to 5 minutes by carrying the last reading. */
function hr_series(int $uid, int $from, int $to): array {
    $raw = hr_between($uid, $from - 300, $to);
    $out = []; $last = null; $lastTs = null;
    foreach ($raw as $ts => $bpm) if ($ts < $from) { $last = $bpm; $lastTs = $ts; }
    for ($t = intdiv($from, 60) * 60; $t < $to; $t += 60) {
        if (isset($raw[$t])) { $last = $raw[$t]; $lastTs = $t; $out[$t] = $last; }
        elseif ($last !== null && $t - $lastTs <= 300) $out[$t] = $last;
    }
    return $out;
}

/** TRIMP for a list of minute readings, plus minutes in each of 5 zones (by heart rate reserve). */
function heart_load(array $mins, array $p): array {
    $female = ($p['sex'] ?? 'male') === 'female';
    [$a, $b] = $female ? [0.86, 1.67] : [0.64, 1.92];
    $load = 0; $zones = [0, 0, 0, 0, 0];
    foreach ($mins as $bpm) {
        $x = hrr_frac($bpm, $p);
        $load += $x * $a * exp($b * $x);
        $zones[$x < 0.6 ? ($x < 0.5 ? 0 : 1) : ($x < 0.7 ? 2 : ($x < 0.8 ? 3 : 4))]++;
    }
    return ['load' => $load, 'zones' => $zones, 'minutes' => count($mins), 'avg' => $mins ? (int) round(array_sum($mins) / count($mins)) : null, 'max' => $mins ? max($mins) : null];
}

/**
 * Minute readings standing in for a WHOOP workout's zone times [zone 0..5 seconds]: each zone at the
 * middle of its band of heart rate reserve (zone 0 is under 50%, mostly standing around between sets).
 */
function zone_minutes(array $zonesSec, array $p): array {
    $mid = [0.25, 0.55, 0.65, 0.75, 0.85, 0.95];
    $out = [];
    foreach ($zonesSec as $i => $sec) {
        $n = (int) round(((float) $sec) / 60);
        if ($n > 0 && isset($mid[$i])) $out = array_merge($out, array_fill(0, $n, (int) round($p['rest_hr'] + $mid[$i] * ($p['max_hr'] - $p['rest_hr']))));
    }
    return $out;
}

/** WHOOP workouts in a range with Unix start and end and zone seconds, for matching to logged sessions. */
function whoop_workouts_for_load(int $uid, string $from, string $to): array {
    if (!whoop_enabled()) return [];
    $out = [];
    foreach (q_all('SELECT whoop_id, date, sport, start_at, end_at, zones, avg_hr FROM whoop_workouts WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $from, $to]) as $w) {
        $a = strtotime((string) $w['start_at']); $b = strtotime((string) $w['end_at']);
        if (!$a || !$b || $b <= $a) continue;
        $out[$w['whoop_id']] = ['id' => $w['whoop_id'], 'date' => $w['date'], 'sport' => $w['sport'], 'start' => $a, 'end' => $b,
            'zones' => $w['zones'] ? (json_decode($w['zones'], true) ?: null) : null, 'avg_hr' => $w['avg_hr'] === null ? null : (int) $w['avg_hr']];
    }
    return $out;
}

/** The WHOOP workout covering most of a window (at least half of the shorter of the two), or null. */
function whoop_match(array $whoop, int $from, int $to, array $used = []): ?array {
    $best = null; $bestOv = 0;
    foreach ($whoop as $id => $w) {
        if (isset($used[$id])) continue;
        $ov = min($to, $w['end']) - max($from, $w['start']);
        if ($ov > $bestOv && $ov >= 0.5 * min($to - $from, $w['end'] - $w['start'])) { $best = $w; $bestOv = $ov; }
    }
    return $best;
}

/** Muscle-mass factor: big lower-body and back muscles cost more than arms and calves. */
function mass_factor(?string $muscle): float {
    return in_array($muscle, ['Quads', 'Glutes', 'Hamstrings', 'Back', 'Full body'], true) ? 1.3 : (in_array($muscle, ['Chest', 'Shoulders', 'Traps', 'Adductors', 'Core'], true) ? 1.0 : 0.6);
}

/** Everything about the workouts in a range, with their exercises' model. */
function workouts_with_sets(int $uid, string $from, string $to): array {
    $rows = q_all('SELECT w.id, w.date, w.name, w.duration_min, w.effort, w.started_at, w.created_at, w.blocks,
            s.exercise_id, s.reps, s.weight_kg, s.rpe, s.warmup, s.duration_s, s.distance_m, s.kcal, s.height_cm, s.band, s.level, s.rounds, s.block, s.round_no, s.equipment,
            e.name ex, e.muscle, e.secondary, e.category, e.measures, e.load_type, e.kind, e.equipment, e.measure, e.per_side, e.rep_lo, e.rep_hi, e.bw_share
        FROM workouts w LEFT JOIN workout_sets s ON s.workout_id = w.id LEFT JOIN exercises e ON e.id = s.exercise_id
        WHERE w.user_id = ? AND w.date BETWEEN ? AND ? ORDER BY w.date, w.id, s.position', [$uid, $from, $to]);
    $out = [];
    foreach ($rows as $r) {
        $id = (int) $r['id'];
        if (!isset($out[$id])) {
            $dur = $r['duration_min'] !== null ? (int) $r['duration_min'] : 60;
            $start = $r['started_at'] !== null ? (int) $r['started_at'] : (int) $r['created_at'] - $dur * 60;
            $out[$id] = ['id' => $id, 'date' => $r['date'], 'name' => $r['name'], 'effort' => $r['effort'] === null ? null : (int) $r['effort'], 'duration_min' => $dur,
                'start' => $start, 'end' => $start + $dur * 60, 'sets' => []];
        }
        if ($r['exercise_id'] === null) continue;
        if (empty($r['category'])) {
            $m = exercise_model_from_legacy(['name' => $r['ex'], 'equipment' => $r['equipment'], 'kind' => $r['kind'], 'measure' => $r['measure'], 'per_side' => $r['per_side']]);
            $r['category'] = $m['category']; $r['load_type'] = $m['load_type']; $r['measures'] = json_encode($m['measures']);
        }
        $r['secondary'] = json_decode($r['secondary'] ?? '[]', true) ?: [];
        $out[$id]['sets'][] = $r;
    }
    return array_values($out);
}

/** How much of the heart load counts for a session with sets: your own effort rating can trim it, never raise it. */
function effort_trim(?int $effort): float { return $effort === null ? 1.0 : max(0.5, min(1, 0.4 + 0.08 * $effort)); }

/** The scale: your hard days land near 17, but it never gets more sensitive than the starting value. */
function output_k(array $loads): float {
    return count($loads) >= 14 ? max(OUTPUT_K_DEFAULT, min(OUTPUT_K_MAX, percentile($loads, 90) / 1.66)) : OUTPUT_K_DEFAULT;
}

/** Load and Output parts for one workout. */
function workout_load(int $uid, array $w, array $p, array $bestE1, array $bands, ?array $whoop = null): array {
    $muscle = 0; $contacts = 0; $working = 0;
    $rpes = array_values(array_filter(array_map(fn($s) => $s['warmup'] ? null : ($s['rpe'] === null ? null : (int) $s['rpe']), $w['sets'])));
    $sessionEffort = $w['effort'] ?? ($rpes ? array_sum($rpes) / count($rpes) : 6);
    foreach ($w['sets'] as $s) {
        if ($s['warmup']) continue;
        $working++;
        $int = 0.7;
        if (($s['load_type'] ?? 'external') === 'external' && $s['weight_kg'] && $s['reps']) {
            $e = e1rm_kg((float) $s['weight_kg'], (int) $s['reps']);
            $best = $bestE1[(int) $s['exercise_id']] ?? null;
            if ($e && $best) $int = max(0.3, min(1.05, $e / $best));
        }
        $rpe = $s['rpe'] !== null ? (int) $s['rpe'] : $sessionEffort;
        $prox = max(0.2, min(1, ($rpe - 3) / 7));
        $muscle += MUSCLE_PER_SET * $int * $prox * mass_factor($s['muscle']);
        if (($s['category'] ?? '') === 'Plyometric' && $s['reps']) { $contacts += (int) $s['reps']; $muscle += 0.14 * (int) $s['reps']; }
    }
    $mins = $p['hr_meds'] ? [] : hr_series($uid, $w['start'], $w['end']);
    $hasHr = count($mins) >= max(5, $w['duration_min'] * 0.5);
    $fromWhoop = false;
    if (!$hasHr && !$p['hr_meds'] && $whoop && $whoop['zones']) {
        $mins = zone_minutes($whoop['zones'], $p);
        $hasHr = count($mins) >= 5; $fromWhoop = $hasHr;
    }
    $heart = $hasHr ? heart_load($mins, $p) : null;
    if ($fromWhoop && $whoop['avg_hr']) $heart['avg'] = $whoop['avg_hr'];
    $srpe = $sessionEffort * $w['duration_min'];
    // Without heart rate, time stands in, but no more than the sets could fill: a workout left open doesn't score.
    $activeMin = $working ? min($w['duration_min'], 10 + 4 * $working) : $w['duration_min'];
    $heartLoad = $hasHr ? $heart['load'] * ($working ? LIFT_HEART_SHARE * effort_trim($w['effort']) : 1) : $sessionEffort * $activeMin * 0.15 * ($working ? 0.5 : 1);
    $src = $hasHr ? ($fromWhoop ? 'whoop' : 'hr') . ($working ? '_sets' : '') : ($working ? 'sets' : 'effort');
    return ['load' => $heartLoad + $muscle, 'heart' => $heartLoad, 'muscle' => $muscle, 'contacts' => $contacts, 'srpe' => round($srpe),
        'source' => $src, 'hr' => $heart, 'effort' => round($sessionEffort, 1)];
}

function cardio_load(int $uid, array $c, array $p, ?array $whoop = null): array {
    $dur = (int) ($c['duration_s'] ?? 0);
    $eff = $c['effort'] ?? 5;
    $srpe = $eff * $dur / 60;
    $mins = [];
    if (!$p['hr_meds'] && $c['start_time'] && $dur) {
        $t0 = strtotime($c['date'] . ' ' . $c['start_time']);
        $mins = hr_series($uid, $t0, $t0 + $dur);
    }
    $hasHr = count($mins) >= max(3, $dur / 60 * 0.5);
    $src = 'hr';
    if (!$hasHr && !$p['hr_meds'] && $whoop && $whoop['zones']) {
        $mins = zone_minutes($whoop['zones'], $p);
        $hasHr = count($mins) >= 3; $src = 'whoop';
    }
    $heart = $hasHr ? heart_load($mins, $p) : null;
    if ($hasHr && $src === 'whoop' && $whoop['avg_hr']) $heart['avg'] = $whoop['avg_hr'];
    if (!$hasHr && !$p['hr_meds'] && ($c['avg_hr'] ?? null)) {
        // Typed-in average heart rate: treat every minute as that average.
        $heart = heart_load(array_fill(0, max(1, (int) round($dur / 60)), (int) $c['avg_hr']), $p);
        $hasHr = true;
    }
    return ['load' => $hasHr ? $heart['load'] : $srpe * 0.15, 'heart' => $hasHr ? $heart['load'] : $srpe * 0.15, 'muscle' => 0, 'srpe' => round($srpe),
        'source' => $hasHr ? $src : 'effort', 'hr' => $heart, 'effort' => $eff];
}

/** A WHOOP workout that wasn't logged in the app, loaded from its zones. Effort follows its average intensity. */
function whoop_only_load(array $w, array $p): ?array {
    if ($p['hr_meds'] || !$w['zones']) return null;
    $mins = zone_minutes($w['zones'], $p);
    if (count($mins) < 3) return null;
    $heart = heart_load($mins, $p);
    if ($w['avg_hr']) $heart['avg'] = $w['avg_hr'];
    $eff = max(1, min(10, (int) round(1.5 + 10 * hrr_frac(array_sum($mins) / count($mins), $p))));
    return ['load' => $heart['load'], 'heart' => $heart['load'], 'muscle' => 0, 'srpe' => $eff * count($mins), 'source' => 'whoop', 'hr' => $heart, 'effort' => $eff];
}

/** Best e1RM per exercise over the last 180 days before a date, for set intensity. */
function best_e1rm_map(int $uid, string $to): array {
    $out = [];
    foreach (q_all('SELECT s.exercise_id, s.weight_kg, s.reps FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
        WHERE w.user_id = ? AND w.date BETWEEN ? AND ? AND s.warmup = 0 AND s.round_no IS NULL AND s.weight_kg > 0 AND s.reps > 0', [$uid, date('Y-m-d', strtotime("$to -180 days")), $to]) as $r) {
        $e = e1rm_kg((float) $r['weight_kg'], (int) $r['reps']);
        $x = (int) $r['exercise_id'];
        if ($e && $e > ($out[$x] ?? 0)) $out[$x] = $e;
    }
    return $out;
}

/**
 * Loads and Output for every day in a range (and the 90 days before, for K). Returns
 * {k, days: {date: {load, output, heart, muscle, everyday, activities: [...]}}}.
 */
function output_days(int $uid, string $from, string $to): array {
    $s = get_settings($uid);
    $p = hr_profile($uid, $s);
    $start = date('Y-m-d', strtotime("$from -90 days"));
    $best = best_e1rm_map($uid, $to);
    $ah = health_daily_between($uid, $start, $to);
    $days = [];
    $whoop = whoop_workouts_for_load($uid, $start, $to);
    $usedWhoop = [];
    $touch = function ($d) use (&$days) { $days[$d] ??= ['load' => 0, 'heart' => 0, 'muscle' => 0, 'everyday' => 0, 'activities' => [], 'workout_kcal' => 0]; };
    foreach (workouts_with_sets($uid, $start, $to) as $w) {
        $m = whoop_match($whoop, $w['start'], $w['end'], $usedWhoop);
        if ($m) $usedWhoop[$m['id']] = true;
        $l = workout_load($uid, $w, $p, $best, $s['bands'], $m);
        $touch($w['date']);
        $days[$w['date']]['activities'][] = ['type' => 'workout', 'id' => $w['id'], 'name' => $w['name'], 'minutes' => $w['duration_min']] + $l;
        $days[$w['date']]['workout_kcal'] += $w['duration_min'] * 6;
    }
    foreach (q_all('SELECT * FROM cardio WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $start, $to]) as $c) {
        $m = null;
        if (!empty($c['whoop_id']) && isset($whoop[$c['whoop_id']]) && !isset($usedWhoop[$c['whoop_id']])) $m = $whoop[$c['whoop_id']];
        elseif ($c['start_time'] && $c['duration_s']) { $t0 = strtotime($c['date'] . ' ' . $c['start_time']); $m = whoop_match($whoop, $t0, $t0 + (int) $c['duration_s'], $usedWhoop); }
        if ($m) $usedWhoop[$m['id']] = true;
        $l = cardio_load($uid, $c, $p, $m);
        $touch($c['date']);
        $days[$c['date']]['activities'][] = ['type' => 'cardio', 'id' => (int) $c['id'], 'name' => $c['activity'], 'activity' => $c['activity'], 'minutes' => (int) round(($c['duration_s'] ?? 0) / 60)] + $l;
        $days[$c['date']]['workout_kcal'] += ($c['duration_s'] ?? 0) / 60 * 8;
    }
    foreach (q_all('SELECT date, duration_s, name FROM stretch_sessions WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $start, $to]) as $st) {
        $touch($st['date']);
        $m = (int) round($st['duration_s'] / 60);
        $days[$st['date']]['activities'][] = ['type' => 'stretch', 'name' => $st['name'], 'minutes' => $m, 'load' => $m * 0.1, 'heart' => $m * 0.1, 'muscle' => 0, 'srpe' => $m * 2, 'source' => 'effort', 'hr' => null, 'effort' => 2];
    }
    foreach ($whoop as $id => $w) {
        if (isset($usedWhoop[$id]) || !($l = whoop_only_load($w, $p))) continue;
        $touch($w['date']);
        $m = (int) round(($w['end'] - $w['start']) / 60);
        $days[$w['date']]['activities'][] = ['type' => 'whoop', 'name' => (whoop_is_strength($w['sport']) ? 'Strength training' : whoop_activity($w['sport'])) . ' (WHOOP)', 'minutes' => $m] + $l;
        $days[$w['date']]['workout_kcal'] += $m * 7;
    }
    foreach ($ah as $d => $r) { if ($r['active_kcal'] !== null) $touch($d); }
    foreach ($days as $d => &$x) {
        foreach ($x['activities'] as $a) { $x['heart'] += $a['heart']; $x['muscle'] += $a['muscle']; }
        $kcal = $ah[$d]['active_kcal'] ?? null;
        $x['everyday'] = $kcal !== null ? max(0, $kcal - $x['workout_kcal']) * 0.035 : 0;
        $x['load'] = $x['heart'] + $x['muscle'] + $x['everyday'];
    }
    unset($x);
    // K: your own hard days land near 17.
    $hist = array_values(array_filter(array_map(fn($d, $x) => $d >= $start && $d < $from || $d >= $from ? $x['load'] : null, array_keys($days), $days), fn($v) => $v > 0));
    $k = output_k($hist);
    $out = [];
    for ($d = $from; $d <= $to; $d = date('Y-m-d', strtotime("$d 12:00 +1 day"))) {
        $x = $days[$d] ?? ['load' => 0, 'heart' => 0, 'muscle' => 0, 'everyday' => 0, 'activities' => []];
        $acts = array_map(fn($a) => ['type' => $a['type'], 'id' => $a['id'] ?? null, 'name' => $a['name'], 'activity' => $a['activity'] ?? null, 'minutes' => $a['minutes'],
            'output' => output_of($a['load'], $k), 'load' => round($a['load'], 1), 'heart' => round($a['heart'], 1), 'muscle' => round($a['muscle'], 1), 'srpe' => $a['srpe'],
            'source' => $a['source'], 'avg_hr' => $a['hr']['avg'] ?? null, 'zones' => $a['hr']['zones'] ?? null, 'effort' => $a['effort']], $x['activities']);
        $o = output_of($x['load'], $k);
        $out[$d] = ['date' => $d, 'output' => $o, 'band' => output_band($o), 'load' => round($x['load'], 1),
            'heart' => round($x['heart'], 1), 'muscle' => round($x['muscle'], 1), 'everyday' => round($x['everyday'], 1), 'everyday_output' => output_of($x['everyday'], $k), 'activities' => $acts];
    }
    return ['k' => round($k, 1), 'k_days' => count($hist), 'profile' => $p, 'days' => $out];
}

/** GET output?from&to (default the last 7 days). */
function route_output(int $uid, string $m) {
    $to = param('to') ?: today();
    $from = param('from') ?: date('Y-m-d', strtotime("$to -6 days"));
    if ($from > $to || (strtotime($to) - strtotime($from)) > 400 * 86400) fail(400, 'Bad range');
    $r = output_days($uid, $from, $to);
    $r['days'] = array_values($r['days']);
    return $r;
}

/** Sets per muscle for a list of sets: the main muscle counts 1, each muscle it also works counts ½. */
function muscle_sets(array $sets): array {
    $out = [];
    foreach ($sets as $s) {
        if ($s['warmup'] || !$s['muscle']) continue;
        $n = ($s['rounds'] ?? null) ? 1 : 1;
        $out[$s['muscle']] = ($out[$s['muscle']] ?? 0) + $n;
        foreach ($s['secondary'] as $m2) if ($m2 !== $s['muscle']) $out[$m2] = ($out[$m2] ?? 0) + 0.5 * $n;
    }
    arsort($out);
    return $out;
}

/** GET workouts/summary?id: Output, load, volume (weight and bodyweight), heart rate zones, muscles, effort spread, records. */
function route_workouts_summary(int $uid, string $m) {
    $id = (int) req_num('id');
    $w0 = q_one('SELECT date FROM workouts WHERE id = ? AND user_id = ?', [$id, $uid]);
    if (!$w0) fail(404, 'Workout not found');
    $od = output_days($uid, $w0['date'], $w0['date']);
    $act = null;
    foreach ($od['days'][$w0['date']]['activities'] as $a) if ($a['type'] === 'workout' && $a['id'] === $id) $act = $a;
    $w = array_values(array_filter(workouts_with_sets($uid, $w0['date'], $w0['date']), fn($x) => $x['id'] === $id))[0];
    $s = get_settings($uid);
    $kg = null;
    foreach (q_all('SELECT weight_kg FROM weights WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 7', [$uid, $w['date']]) as $r) $kg[] = (float) $r['weight_kg'];
    $bw = $kg ? array_sum($kg) / count($kg) : 80;
    $vol = 0; $bwVol = 0; $working = 0; $eff = array_fill(1, 10, 0);
    foreach ($w['sets'] as $st) {
        if ($st['warmup']) continue;
        $working++;
        if ($st['rpe']) $eff[(int) $st['rpe']]++;
        $load = $st['load_type'] ?? 'external';
        $reps = (int) ($st['reps'] ?? 0);
        if (kind_in_volume(CATEGORY_KIND[$st['category']] ?? 'lift') && in_array($load, ['external', 'machine'], true)) $vol += (float) $st['weight_kg'] * $reps;
        elseif (in_array($load, ['bodyweight', 'bw_plus', 'assisted'], true) && $reps) {
            $share = $st['bw_share'] !== null ? (float) $st['bw_share'] : 0.7;
            $add = $load === 'bw_plus' ? (float) $st['weight_kg'] : ($load === 'assisted' ? -(float) $st['weight_kg'] : 0);
            $bwVol += max(0, $bw * $share + $add) * $reps;
        }
    }
    // Records set in this session: compare against everything before it.
    $recs = [];
    $before = [];
    foreach (q_all('SELECT s.exercise_id, s.weight_kg, s.reps, s.duration_s, s.height_cm, s.distance_m FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
        WHERE w.user_id = ? AND s.warmup = 0 AND s.round_no IS NULL AND (w.date < ? OR (w.date = ? AND w.id < ?))', [$uid, $w['date'], $w['date'], $id]) as $r) {
        $x = (int) $r['exercise_id'];
        $e = e1rm_kg($r['weight_kg'] === null ? null : (float) $r['weight_kg'], $r['reps'] === null ? null : (int) $r['reps']);
        $before[$x]['e1rm'] = max($before[$x]['e1rm'] ?? 0, $e ?? 0);
        $before[$x]['reps'] = max($before[$x]['reps'] ?? 0, (int) $r['reps']);
        $before[$x]['height'] = max($before[$x]['height'] ?? 0, (float) $r['height_cm']);
        $before[$x]['time'] = max($before[$x]['time'] ?? 0, (int) $r['duration_s']);
        $before[$x]['any'] = true;
    }
    foreach ($w['sets'] as $st) {
        if ($st['warmup'] || !empty($st['round_no'])) continue;
        $x = (int) $st['exercise_id'];
        if (empty($before[$x]['any'])) continue;
        $e = e1rm_kg($st['weight_kg'] === null ? null : (float) $st['weight_kg'], $st['reps'] === null ? null : (int) $st['reps']);
        $load = $st['load_type'] ?? 'external';
        if ($e && $load === 'external' && $e > $before[$x]['e1rm'] + 0.01) $recs[$x] = ['name' => $st['ex'], 'what' => 'Best estimated max', 'kind' => 'kg', 'v' => round($e, 1)];
        elseif (in_array($load, ['bodyweight', 'none'], true) && $st['reps'] && (int) $st['reps'] > $before[$x]['reps'] && empty(json_decode($st['measures'] ?? '[]', true)[1] ?? null)) $recs[$x] = ['name' => $st['ex'], 'what' => 'Most reps', 'kind' => 'reps', 'v' => (int) $st['reps']];
        elseif ($st['height_cm'] && (float) $st['height_cm'] > $before[$x]['height']) $recs[$x] = ['name' => $st['ex'], 'what' => 'Highest', 'kind' => 'height', 'v' => (float) $st['height_cm']];
    }
    return [
        'output' => $act['output'] ?? 0, 'band' => output_band($act['output'] ?? 0), 'load' => $act['load'] ?? 0, 'heart' => $act['heart'] ?? 0, 'muscle' => $act['muscle'] ?? 0,
        'source' => $act['source'] ?? 'effort', 'srpe' => $act['srpe'] ?? 0, 'effort' => $act['effort'] ?? null, 'avg_hr' => $act['avg_hr'] ?? null, 'zones' => $act['zones'] ?? null,
        'minutes' => $w['duration_min'], 'working_sets' => $working, 'volume_kg' => round($vol), 'bw_volume_kg' => round($bwVol),
        'muscles' => muscle_sets($w['sets']), 'efforts' => array_values($eff), 'records' => array_values($recs), 'k' => $od['k'],
    ];
}

/* ---------- training analytics ---------- */

const PUSH_MUSCLES = ['Chest', 'Shoulders', 'Triceps'];
const PULL_MUSCLES = ['Back', 'Biceps', 'Rear delts', 'Traps'];

/** The type a session's load counts as on the load chart. */
function load_type_of(array $a): string {
    if ($a['type'] === 'workout') return 'lifting';
    if ($a['type'] === 'stretch') return 'stretching';
    if (in_array($a['activity'] ?? '', ['Boxing', 'Kickboxing'], true)) return 'boxing';
    if (in_array($a['activity'] ?? '', ['Walk', 'Hike'], true)) return 'walks';
    return 'cardio';
}

function route_training_analytics(int $uid, string $m) {
    $s = get_settings($uid);
    $today = today();
    $ws = week_start($today);
    $last = date('Y-m-d', strtotime("$ws 12:00 -7 days"));         // last complete week
    $from = date('Y-m-d', strtotime("$ws 12:00 -77 days"));         // 12 weeks with this one
    $od = output_days($uid, $from, $today);
    $days = $od['days'];

    // Session load by day and type, weeks, monotony and weekly stress.
    $weekly = [];
    foreach ($days as $d => $x) {
        $w = week_start($d);
        $weekly[$w] ??= 0;
        foreach ($x['activities'] as $a) $weekly[$w] += $a['srpe'];
    }
    ksort($weekly);
    $weeks = []; $prev = null;
    foreach ($weekly as $w => $v) {
        $chg = $prev ? round(($v / $prev - 1) * 100) : null;
        $weeks[] = ['week' => $w, 'load' => (int) round($v), 'change_pct' => $chg, 'jump' => $chg !== null && $chg >= 30 && $w < $ws];
        $prev = $v ?: null;
    }
    $lastDays = [];
    for ($i = 0; $i < 7; $i++) {
        $d = date('Y-m-d', strtotime("$last 12:00 +$i days"));
        $by = ['lifting' => 0, 'cardio' => 0, 'boxing' => 0, 'stretching' => 0, 'walks' => 0];
        foreach ($days[$d]['activities'] ?? [] as $a) $by[load_type_of($a)] += $a['srpe'];
        $lastDays[] = ['date' => $d, 'by' => $by, 'total' => array_sum($by), 'output' => $days[$d]['output'] ?? 0];
    }
    $tot = array_column($lastDays, 'total');
    $mean = array_sum($tot) / 7;
    $sd = sqrt(array_sum(array_map(fn($v) => ($v - $mean) ** 2, $tot)) / 7);
    $monotony = $sd > 0 ? round($mean / $sd, 1) : null;
    $weekLoad = array_sum($tot);
    $prevWeek = $weekly[date('Y-m-d', strtotime("$last 12:00 -7 days"))] ?? null;

    // Muscles: sets per muscle last week, days trained, push and pull, quads and hamstrings, effort spread.
    $wk = workouts_with_sets($uid, $last, date('Y-m-d', strtotime("$last 12:00 +6 days")));
    $allSets = array_merge(...array_map(fn($w) => array_map(fn($x) => $x + ['date' => $w['date']], $w['sets']), $wk ?: [['sets' => [], 'date' => null]]));
    $sets = muscle_sets($allSets);
    $freq = [];
    foreach ($allSets as $x) if (!$x['warmup'] && $x['muscle']) $freq[$x['muscle']][$x['date']] = true;
    $muscles = [];
    foreach (['Back', 'Chest', 'Quads', 'Glutes', 'Shoulders', 'Core', 'Triceps', 'Biceps', 'Hamstrings', 'Calves'] as $mn) {
        $dates = array_keys($freq[$mn] ?? []);
        $muscles[] = ['muscle' => $mn, 'sets' => $sets[$mn] ?? 0, 'days' => array_map(fn($d) => (int) date('N', strtotime($d)) - 1, $dates)];
    }
    foreach ($sets as $mn => $v) if (!in_array($mn, array_column($muscles, 'muscle'), true)) $muscles[] = ['muscle' => $mn, 'sets' => $v, 'days' => array_map(fn($d) => (int) date('N', strtotime($d)) - 1, array_keys($freq[$mn] ?? []))];
    $sum = fn($list) => array_sum(array_map(fn($m) => $sets[$m] ?? 0, $list));
    $eff = ['low' => 0, 'mid' => 0, 'high' => 0, 'none' => 0];
    foreach ($allSets as $x) { if ($x['warmup']) continue; $r = $x['rpe']; $eff[$r === null ? 'none' : ($r <= 6 ? 'low' : ($r <= 9 ? 'mid' : 'high'))]++; }

    // Next steps: exercises ready to move up (top of the rep range on every working set last time), and stalls.
    $recent = workouts_with_sets($uid, date('Y-m-d', strtotime("$today -56 days")), $today);
    $byEx = [];
    // Circuit rounds don't drive rep-range progressions: they're as many reps as you can in a set time.
    foreach ($recent as $w) foreach ($w['sets'] as $x) if (!$x['warmup'] && empty($x['round_no'])) $byEx[(int) $x['exercise_id']][$w['id']][] = $x;
    $imperial = ($s['units'] ?? 'imperial') === 'imperial';
    $ready = []; $stalled = [];
    $loops = array_values(array_filter($s['bands'], fn($b) => $b['kind'] === 'loop'));
    usort($loops, fn($a, $b) => ($a['lo_kg'] + $a['hi_kg']) <=> ($b['lo_kg'] + $b['hi_kg']));
    foreach ($byEx as $x => $sessions) {
        $sessionsL = array_values($sessions);
        $lastS = end($sessionsL);
        $e = $lastS[0];
        $meas = json_decode($e['measures'] ?? '["reps"]', true) ?: ['reps'];
        if ($meas[0] !== 'reps' || count($meas) > 1) continue;
        $hi = $e['rep_hi'] !== null ? (int) $e['rep_hi'] : ($e['load_type'] === 'external' ? 12 : 15);
        $lo = $e['rep_lo'] !== null ? (int) $e['rep_lo'] : null;
        $allTop = count($lastS) >= 2 && min(array_map(fn($q) => (int) $q['reps'], $lastS)) >= $hi;
        $load = $e['load_type'] ?? 'external';
        if ($allTop) {
            $sug = null;
            $topKg = max(array_map(fn($q) => (float) $q['weight_kg'], $lastS));
            $lower = in_array($e['muscle'], ['Quads', 'Glutes', 'Hamstrings', 'Back'], true) && in_array($e['equipment'], ['Barbell', 'Trap bar'], true);
            if ($load === 'external') {
                $step = in_array($e['equipment'], ['Kettlebell'], true) ? 4 : ($imperial ? ($lower ? 10 : 5) / 2.20462 : ($lower ? 5 : 2.5));
                $sug = ['kind' => 'kg', 'v' => round($topKg + $step, 2), 'from' => $topKg, 'note' => $e['equipment'] === 'Kettlebell' ? 'next bell' : 'add weight', 'reps' => $lo ?? max(1, $hi - 4)];
            } elseif ($load === 'bodyweight') $sug = ['kind' => 'added', 'v' => $imperial ? 10 / 2.20462 : 5, 'note' => 'add a vest or belt, back to the bottom of the range', 'reps' => $lo ?? max(1, $hi - 4)];
            elseif ($load === 'bw_plus') $sug = ['kind' => 'added', 'v' => round($topKg + ($imperial ? 5 / 2.20462 : 2.5), 2), 'from' => $topKg, 'note' => 'more added weight', 'reps' => $lo ?? max(1, $hi - 4)];
            elseif ($load === 'assisted') $sug = ['kind' => 'assist', 'v' => max(0, round($topKg - ($imperial ? 10 / 2.20462 : 5), 2)), 'from' => $topKg, 'note' => 'less assistance', 'reps' => $lo ?? max(1, $hi - 4)];
            elseif ($load === 'band') {
                $cur = (string) $lastS[0]['band'];
                $names = array_column($loops, 'name');
                $i = array_search($cur, $names, true);
                $next = $i === false ? null : ($names[$i + 1] ?? (count($names) >= 2 ? end($names) . ' + ' . $names[0] : null));
                $sug = ['kind' => 'band', 'v' => $next, 'from' => $cur, 'note' => 'next band', 'reps' => $lo ?? max(1, $hi - 5)];
            } elseif ($load === 'machine') $sug = ['kind' => 'level', 'v' => max(array_map(fn($q) => (float) $q['level'], $lastS)) + 1, 'note' => 'next pin', 'reps' => $lo ?? max(1, $hi - 4)];
            if ($sug && $sug['v'] !== null) $ready[] = ['exercise_id' => $x, 'name' => $e['ex'], 'load_type' => $load, 'sets' => count($lastS), 'reps' => $hi, 'suggest' => $sug];
        } elseif (count($sessionsL) >= 4 && $load === 'external') {
            $bestOf = fn($ss) => max(array_map(fn($q) => e1rm_kg((float) $q['weight_kg'], (int) $q['reps']) ?? 0, $ss));
            $before = max(array_map($bestOf, array_slice($sessionsL, 0, -3)));
            $l3 = max(array_map($bestOf, array_slice($sessionsL, -3)));
            if ($before > 0 && $l3 <= $before * 1.005) $stalled[] = ['exercise_id' => $x, 'name' => $e['ex'], 'sessions' => 3, 'e1rm_kg' => round($before, 1), 'load_type' => $load];
        } elseif (count($sessionsL) >= 4 && $load === 'assisted') {
            $minA = fn($ss) => min(array_map(fn($q) => (float) $q['weight_kg'], $ss));
            if ($minA(array_slice($sessionsL, -3)) >= $minA(array_slice($sessionsL, 0, -3))) $stalled[] = ['exercise_id' => $x, 'name' => $e['ex'], 'sessions' => 3, 'assist_kg' => $minA(array_slice($sessionsL, -3)), 'load_type' => $load];
        }
    }

    // Endurance: easy and hard minutes (last 4 weeks), pace at 140 bpm by week, heart rate drift on long steady runs.
    $p = $od['profile'];
    $z = [0, 0, 0, 0, 0]; $byEffort = ['easy' => 0, 'mod' => 0, 'hard' => 0];
    $runs = [];
    $since = date('Y-m-d', strtotime("$today -27 days"));
    foreach ($days as $d => $x) foreach ($x['activities'] as $a) {
        if ($a['type'] !== 'cardio') continue;
        if ($d >= $since) {
            if ($a['zones']) foreach ($a['zones'] as $i => $v) $z[$i] += $v;
            else $byEffort[$a['effort'] <= 4 ? 'easy' : ($a['effort'] <= 6 ? 'mod' : 'hard')] += $a['minutes'];
        }
    }
    $easy = $z[0] + $z[1] + $byEffort['easy']; $mod = $z[2] + $byEffort['mod']; $hard = $z[3] + $z[4] + $byEffort['hard'];
    foreach (q_all("SELECT * FROM cardio WHERE user_id = ? AND activity = 'Run' AND date >= ? AND distance_m > 0 AND duration_s > 0 ORDER BY date", [$uid, $from]) as $c) {
        $avg = $c['avg_hr'] ? (int) $c['avg_hr'] : null;
        $drift = null;
        if ($c['start_time'] && $c['duration_s'] >= 2400 && !$p['hr_meds']) {
            $t0 = strtotime($c['date'] . ' ' . $c['start_time']);
            $mins = array_values(hr_series($uid, $t0 + 600, $t0 + (int) $c['duration_s']));
            if (count($mins) >= 20) {
                $half = intdiv(count($mins), 2);
                $a1 = array_sum(array_slice($mins, 0, $half)) / $half; $a2 = array_sum(array_slice($mins, $half)) / (count($mins) - $half);
                $drift = round(($a2 / $a1 - 1) * 100, 1);
                $avg ??= (int) round(array_sum($mins) / count($mins));
            }
        }
        $runs[] = ['date' => $c['date'], 'distance_m' => (float) $c['distance_m'], 'duration_s' => (int) $c['duration_s'], 'avg_hr' => $avg, 'drift' => $drift, 'setting' => $c['setting'],
            'pace' => $c['duration_s'] / ($c['distance_m'] / 1000)];
    }
    // Pace at 140 bpm: each run's pace adjusted along your own pace-to-heart-rate slope.
    $withHr = array_values(array_filter($runs, fn($r) => $r['avg_hr'] >= 110 && $r['avg_hr'] <= 175));
    $slope = null;
    if (count($withHr) >= 4) {
        $mx = array_sum(array_column($withHr, 'avg_hr')) / count($withHr); $my = array_sum(array_column($withHr, 'pace')) / count($withHr);
        $num = 0; $den = 0;
        foreach ($withHr as $r) { $num += ($r['avg_hr'] - $mx) * ($r['pace'] - $my); $den += ($r['avg_hr'] - $mx) ** 2; }
        $slope = $den ? $num / $den : null;
        if ($slope !== null && $slope > 0) $slope = null; // faster with higher heart rate is the only sensible slope
    }
    $paceWeeks = [];
    if ($slope !== null) foreach ($withHr as $r) { $w = week_start($r['date']); $paceWeeks[$w][] = $r['pace'] + $slope * (140 - $r['avg_hr']); }
    ksort($paceWeeks);
    $pace140 = array_map(fn($w, $v) => ['week' => $w, 'sec_per_km' => round(array_sum($v) / count($v))], array_keys($paceWeeks), $paceWeeks);

    return [
        'k' => $od['k'], 'profile' => $p,
        'output' => array_values(array_map(fn($x) => ['date' => $x['date'], 'output' => $x['output'], 'band' => $x['band']], $days)),
        'sessions' => array_merge(...array_map(fn($x) => array_map(fn($a) => ['date' => $x['date'], 'name' => $a['name'], 'type' => $a['type'], 'output' => $a['output']], $x['activities']), array_values($days))),
        'load' => ['last_week' => $last, 'days' => $lastDays, 'week_load' => (int) round($weekLoad), 'prev_week_load' => $prevWeek === null ? null : (int) round($prevWeek),
            'monotony' => $monotony, 'stress' => $monotony ? (int) round($weekLoad * $monotony) : null, 'weeks' => $weeks],
        'muscles' => ['week' => $last, 'list' => $muscles, 'push' => $sum(PUSH_MUSCLES), 'pull' => $sum(PULL_MUSCLES), 'quads' => $sets['Quads'] ?? 0, 'hams' => $sets['Hamstrings'] ?? 0, 'effort' => $eff],
        'next' => ['ready' => $ready, 'stalled' => $stalled],
        'endurance' => ['easy' => $easy, 'moderate' => $mod, 'hard' => $hard, 'pace140' => $pace140, 'runs' => array_slice(array_reverse(array_values(array_filter($runs, fn($r) => $r['drift'] !== null))), 0, 6)],
    ];
}
