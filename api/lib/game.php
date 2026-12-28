<?php
// Goals, challenges, week streaks, earned passes and milestones.
//
// A goal is one measurement with an end date (weight, waist, a lift, a circuit total, a run time, a habit count, a lab value).
// A challenge is an ongoing weekly target with no end date (lift 4 times, 180 g protein on 5 days, 9,000 steps on average...).
// Each Monday-to-Sunday week counts when enough challenges are met (4 of 5 by default). Counted weeks make the streak.
// Passes are earned, at most 2 saved: a perfect week (every challenge met) or a steady run (6 counted weeks, then every 4 more).
// A missed week uses a saved pass if there is one (never two weeks in a row). With no pass, the streak pauses; making the
// next week count repairs it (a comeback). Two missed weeks in a row end it.

const GOAL_METRICS = ['weight', 'measurement', 'lift', 'circuit', 'cardio_time', 'habit_count', 'lab', 'fast_count', 'fast_hours', 'fast_longest'];
const CHALLENGE_METRICS = ['workouts', 'cardio', 'steps_avg', 'protein_days', 'fiber_days', 'calorie_days', 'sleep_nights', 'habit_days', 'logged_days', 'fast_days'];
const PASS_CAP = 2;

function game_today(): string { return today(); }
function wk_add(string $d, int $days): string { return date('Y-m-d', strtotime("$d 12:00 " . ($days >= 0 ? '+' : '') . "$days days")); }

function goal_row_out(array $r): array {
    return ['id' => (int) $r['id'], 'kind' => $r['kind'], 'metric' => $r['metric'], 'ref' => $r['ref'], 'name' => $r['name'], 'unit' => $r['unit'],
        'start_value' => $r['start_value'] === null ? null : (float) $r['start_value'], 'target' => $r['target'] === null ? null : (float) $r['target'],
        'threshold' => $r['threshold'] === null ? null : (float) $r['threshold'], 'per_week' => $r['per_week'] === null ? null : (float) $r['per_week'],
        'start_date' => $r['start_date'], 'end_date' => $r['end_date'], 'counts' => (bool) $r['counts'], 'show_today' => (bool) $r['show_today'],
        'status' => $r['status'], 'finished_on' => $r['finished_on'], 'sort' => (int) $r['sort'], 'reward' => $r['reward'] ?? null];
}

/* ---------------- current values for goals ---------------- */

/** Trend-ish body weight (kg) on a date: the 7-day average of weigh-ins up to it. */
function game_weight_on(int $uid, string $date): ?float {
    $v = q_val('SELECT AVG(weight_kg) FROM weights WHERE user_id = ? AND date > ? AND date <= ?', [$uid, wk_add($date, -7), $date]);
    if ($v !== null && $v !== false) return round((float) $v, 2);
    $last = q_val('SELECT weight_kg FROM weights WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1', [$uid, $date]);
    return $last === null || $last === false ? null : (float) $last;
}

function game_best_e1rm(int $uid, int $exerciseId, string $to): ?float {
    $best = null;
    foreach (q_all('SELECT s.weight_kg, s.reps FROM workout_sets s JOIN workouts w ON w.id = s.workout_id WHERE w.user_id = ? AND s.exercise_id = ? AND w.date <= ?
        AND s.warmup = 0 AND s.round_no IS NULL AND s.weight_kg > 0 AND s.reps > 0', [$uid, $exerciseId, $to]) as $s) {
        $e = (float) $s['weight_kg'] * (1 + min((int) $s['reps'], 12) / 30);
        if ($best === null || $e > $best) $best = $e;
    }
    return $best === null ? null : round($best, 1);
}

/** The value a goal measures, on a date (or now). Null when nothing is logged yet. */
function goal_value(int $uid, array $g, ?string $on = null): ?float {
    $on ??= game_today();
    switch ($g['metric']) {
        case 'weight': return game_weight_on($uid, $on);
        case 'measurement':
            $v = q_val('SELECT value FROM measurements WHERE user_id = ? AND kind = ? AND date <= ? ORDER BY date DESC LIMIT 1', [$uid, (string) $g['ref'], $on]);
            return $v === null || $v === false ? null : (float) $v;
        case 'lift': return game_best_e1rm($uid, (int) $g['ref'], $on);
        case 'circuit':
            if (!function_exists('circuit_sessions') || !preg_match('/^[a-f0-9]{12}$/', (string) $g['ref'])) return null;
            $best = null;
            foreach (circuit_sessions($uid, (string) $g['ref'], 200) as $s) if ($s['date'] <= $on && ($best === null || $s['total'] > $best)) $best = (float) $s['total'];
            return $best;
        case 'cardio_time':
            // Best time for the distance (threshold, metres), scaled from any session at least that long. Lower is better.
            [$act] = array_pad(explode('|', (string) $g['ref']), 1, 'Run');
            $dist = (float) ($g['threshold'] ?: 1609.34);
            $best = null;
            foreach (q_all('SELECT duration_s, distance_m FROM cardio WHERE user_id = ? AND activity = ? AND date <= ? AND distance_m >= ? AND duration_s > 0',
                [$uid, $act, $on, $dist * 0.98]) as $c) {
                $t = (float) $c['duration_s'] * $dist / (float) $c['distance_m'];
                if ($best === null || $t < $best) $best = $t;
            }
            return $best === null ? null : round($best);
        case 'habit_count':
            return (float) q_val('SELECT COUNT(*) FROM habit_logs WHERE user_id = ? AND habit_id = ? AND done = 1 AND date BETWEEN ? AND ?', [$uid, (int) $g['ref'], $g['start_date'], $on]);
        case 'lab':
            $v = q_val('SELECT value FROM labs WHERE user_id = ? AND marker = ? AND date <= ? ORDER BY date DESC LIMIT 1', [$uid, (string) $g['ref'], $on]);
            return $v === null || $v === false ? null : (float) $v;
        case 'fast_count': case 'fast_hours': case 'fast_longest':
            // Fasts that ended from the goal's start through $on. Count: those at least threshold hours (16 by default).
            $from = strtotime($g['start_date'] . ' 00:00'); $to = strtotime("$on 23:59:59");
            $mins = array_map(fn($r) => ((int) $r['end_at'] - (int) $r['start_at']) / 60,
                q_all("SELECT start_at, end_at FROM fasts WHERE user_id = ? AND source != 'void' AND end_at IS NOT NULL AND end_at BETWEEN ? AND ?", [$uid, $from, $to]));
            if ($g['metric'] === 'fast_count') { $need = (float) ($g['threshold'] ?: 16) * 60; return (float) count(array_filter($mins, fn($m) => $m >= $need)); }
            if ($g['metric'] === 'fast_hours') return round(array_sum($mins) / 60, 1);
            return $mins ? round(max($mins) / 60, 1) : 0.0;
    }
    return null;
}

/** Progress, pace and a short series for a goal. Marks it hit or missed when that has happened. */
function goal_status(int $uid, array $g): array {
    $today = game_today();
    $cur = goal_value($uid, $g);
    $start = $g['start_value'] ?? goal_value($uid, $g, $g['start_date']) ?? $cur;
    $target = (float) $g['target'];
    $lowerBetter = $start !== null && $target < $start;
    $span = $start === null ? 0 : $target - $start;
    $pct = $cur === null || $start === null || abs($span) < 1e-9 ? 0 : max(0, min(1, ($cur - $start) / $span));
    $hit = $cur !== null && ($lowerBetter ? $cur <= $target : $cur >= $target);
    $total = max(1, (strtotime($g['end_date'] . ' 12:00') - strtotime($g['start_date'] . ' 12:00')) / 86400);
    $elapsed = max(0, min($total, (strtotime("$today 12:00") - strtotime($g['start_date'] . ' 12:00')) / 86400));
    $expected = $elapsed / $total;
    $expVal = $start === null ? null : $start + $span * $expected;
    $gap = $cur === null || $expVal === null ? null : ($lowerBetter ? $expVal - $cur : $cur - $expVal); // positive: ahead
    $state = $hit ? 'hit' : ($today > $g['end_date'] ? 'missed' : ($cur === null ? 'waiting' : ($pct >= $expected + 0.1 ? 'ahead' : ($pct >= $expected - 0.05 ? 'on_pace' : 'behind'))));
    if ($g['status'] === 'active' && ($state === 'hit' || $state === 'missed')) {
        db_update('goals', ['status' => $state, 'finished_on' => $state === 'hit' ? $today : $g['end_date']], ['id' => $g['id']]);
        $g['status'] = $state; $g['finished_on'] = $state === 'hit' ? $today : $g['end_date'];
    }
    // Weekly points from the start to now for the chart.
    $series = [];
    for ($d = $g['start_date']; $d <= min($today, $g['end_date']); $d = wk_add($d, 7)) $series[] = ['date' => $d, 'value' => goal_value($uid, $g, $d)];
    if (!$series || end($series)['date'] !== min($today, $g['end_date'])) $series[] = ['date' => min($today, $g['end_date']), 'value' => $cur];
    return $g + ['current' => $cur, 'start' => $start, 'pct' => round($pct * 100), 'expected_pct' => round($expected * 100), 'state' => $state,
        'gap' => $gap === null ? null : round($gap, 2), 'lower_better' => $lowerBetter, 'series' => $series,
        'weekly_needed' => $start === null || $cur === null || $hit ? null : round(($target - $cur) / max(1, (strtotime($g['end_date'] . ' 12:00') - strtotime("$today 12:00")) / 604800), 2)];
}

/* ---------------- challenges, week by week ---------------- */

function game_protein_target(int $uid, array $s, string $date): float {
    if (($s['program'] ?? '') === 'manual') return (float) $s['manual_targets']['protein'];
    $c = q_val('SELECT protein FROM checkins WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1', [$uid, $date]);
    return $c ? (float) $c : (float) ($s['manual_targets']['protein'] ?? 160);
}
function game_kcal_target(int $uid, array $s, string $date): ?float {
    if (($s['program'] ?? '') === 'manual') return (float) $s['manual_targets']['kcal'];
    $c = q_val('SELECT kcal FROM checkins WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1', [$uid, $date]);
    return $c ? (float) $c : null;
}

/** Everything the challenges need for one week, read once. */
function game_week_data(int $uid, string $ws): array {
    $we = wk_add($ws, 6);
    $diary = [];
    foreach (q_all('SELECT date, COUNT(*) n, SUM(kcal) k, SUM(protein) p, SUM(fiber) f FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date', [$uid, $ws, $we]) as $r)
        $diary[$r['date']] = ['n' => (int) $r['n'], 'kcal' => (float) $r['k'], 'protein' => (float) $r['p'], 'fiber' => (float) $r['f']];
    $sched = 0;
    foreach (schedule_occurrences(schedule_rows($uid), $ws, $we) as $o) if ($o['kind'] === 'strength') $sched++;
    $sleep = [];
    if (whoop_enabled()) foreach (q_all('SELECT date, sleep_hours FROM whoop_daily WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $ws, $we]) as $r) if ($r['sleep_hours'] !== null) $sleep[$r['date']] = (float) $r['sleep_hours'];
    $steps = [];
    foreach (health_daily_between($uid, $ws, $we) as $d => $r) if (($r['steps'] ?? null) !== null) $steps[$d] = (float) $r['steps'];
    $block = function_exists('active_block') ? active_block($uid, $ws) : null;
    return ['ws' => $ws, 'we' => $we, 'diary' => $diary,
        'workouts' => (int) q_val('SELECT COUNT(DISTINCT date) FROM workouts WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $ws, $we]),
        'cardio' => count(cardio_sessions($uid, $ws, $we)), 'scheduled' => $sched, 'sleep' => $sleep, 'steps' => $steps,
        'deload' => $block && ($block['now']['phase'] ?? '') === 'deload'];
}

/** One challenge in one week: what counts, what's needed, whether it's met, and whether it still can be. */
function challenge_week(int $uid, array $c, array $wd, array $s, string $today): array {
    $days = 0; $open = 0;
    for ($i = 0; $i < 7; $i++) { $d = wk_add($wd['ws'], $i); if ($d < $today) $days++; if ($d >= $today) $open++; }
    if ($wd['we'] < $today) { $days = 7; $open = 0; }
    $need = (float) ($c['per_week'] ?? 1);
    $val = 0.0; $unit = '';
    switch ($c['metric']) {
        case 'workouts':
            if (!empty($s['game']['follow_schedule']) && $wd['scheduled'] > 0) $need = min($need, $wd['scheduled']);
            if (!empty($s['game']['deload_light']) && $wd['deload']) $need = max(1, ceil($need / 2));
            $val = $wd['workouts']; $unit = 'sessions'; break;
        case 'cardio':
            if (!empty($s['game']['deload_light']) && $wd['deload']) $need = max(1, ceil($need / 2));
            $val = $wd['cardio']; $unit = 'sessions'; break;
        case 'steps_avg':
            $vals = array_values(array_filter($wd['steps'], fn($v, $d) => $d <= $today, ARRAY_FILTER_USE_BOTH));
            $val = $vals ? array_sum($vals) / count($vals) : 0;
            $need = (float) ($c['threshold'] ?: 9000);
            if (!empty($s['game']['deload_light']) && $wd['deload']) $need = round($need * 0.8);
            $met = $val >= $need && count($vals) >= min(5, $days + ($open ? 1 : 0));
            $left = max(0, $open);
            $needPerDay = $left ? max(0, ($need * 7 - array_sum($vals)) / $left) : null;
            return ['value' => round($val), 'needed' => $need, 'met' => $wd['we'] < $today ? $val >= $need : $met, 'unit' => 'steps', 'possible' => $left > 0 || $val >= $need,
                'per_day_needed' => $needPerDay === null ? null : round($needPerDay), 'days_left' => $left];
        case 'protein_days':
            foreach ($wd['diary'] as $d => $x) if ($x['protein'] >= ($c['threshold'] ?: game_protein_target($uid, $s, $d))) $val++;
            $unit = 'days'; break;
        case 'fiber_days':
            foreach ($wd['diary'] as $x) if ($x['fiber'] >= ($c['threshold'] ?: 30)) $val++;
            $unit = 'days'; break;
        case 'calorie_days':
            foreach ($wd['diary'] as $d => $x) { $t = game_kcal_target($uid, $s, $d); if ($t && abs($x['kcal'] / $t - 1) <= 0.1) $val++; }
            $unit = 'days'; break;
        case 'sleep_nights':
            foreach ($wd['sleep'] as $h) if ($h >= ($c['threshold'] ?: 7)) $val++;
            $unit = 'nights'; break;
        case 'habit_days':
            $val = (float) q_val('SELECT COUNT(*) FROM habit_logs WHERE user_id = ? AND habit_id = ? AND done = 1 AND date BETWEEN ? AND ?', [$uid, (int) $c['ref'], $wd['ws'], $wd['we']]);
            $unit = 'days'; break;
        case 'logged_days':
            $val = count(array_filter($wd['diary'], fn($x) => $x['n'] > 0)); $unit = 'days'; break;
        case 'fast_days':
            // Days this week with a fast that met its goal, counted on the day it ended.
            $days = [];
            foreach (q_all("SELECT start_at, end_at, target_min FROM fasts WHERE user_id = ? AND source != 'void' AND end_at BETWEEN ? AND ?",
                [$uid, strtotime($wd['ws'] . ' 00:00'), strtotime($wd['we'] . ' 23:59:59')]) as $r)
                if (((int) $r['end_at'] - (int) $r['start_at']) / 60 >= (int) $r['target_min']) $days[date('Y-m-d', (int) $r['end_at'])] = true;
            $val = count($days); $unit = 'days'; break;
    }
    return ['value' => $val, 'needed' => $need, 'met' => $val >= $need, 'unit' => $unit, 'possible' => $val >= $need || $val + $open >= $need, 'days_left' => $open];
}

function game_challenges(int $uid, bool $countingOnly = false): array {
    $rows = array_map('goal_row_out', q_all("SELECT * FROM goals WHERE user_id = ? AND kind = 'challenge' AND status = 'active' ORDER BY sort, id", [$uid]));
    return $countingOnly ? array_values(array_filter($rows, fn($c) => $c['counts'])) : $rows;
}

/** A week's result: each challenge, how many met, how many needed. */
function game_week_result(int $uid, string $ws, array $s, ?array $challenges = null): array {
    $today = game_today();
    $challenges ??= game_challenges($uid);
    $wd = game_week_data($uid, $ws);
    $items = [];
    foreach ($challenges as $c) {
        if ($c['start_date'] > $wd['we']) continue; // added after this week
        $items[] = ['id' => $c['id'], 'name' => $c['name'], 'metric' => $c['metric'], 'counts' => $c['counts']] + challenge_week($uid, $c, $wd, $s, $today);
    }
    $counting = array_values(array_filter($items, fn($x) => $x['counts']));
    $met = count(array_filter($counting, fn($x) => $x['met']));
    $total = count($counting);
    $needed = min((int) ($s['game']['rule'] ?? 4), $total);
    return ['week' => $ws, 'items' => $items, 'met' => $met, 'total' => $total, 'needed' => $needed, 'deload' => $wd['deload'],
        'possible' => count(array_filter($counting, fn($x) => $x['met'] || $x['possible'])) >= $needed];
}

/** Closed weeks since challenges began, stored once so editing challenges later doesn't rewrite history. */
function game_closed_weeks(int $uid, array $s): array {
    $first = q_val("SELECT MIN(start_date) FROM goals WHERE user_id = ? AND kind = 'challenge'", [$uid]);
    if (!$first) return [];
    $cur = week_start(game_today());
    $stored = [];
    foreach (q_all('SELECT * FROM game_weeks WHERE user_id = ? ORDER BY week', [$uid]) as $r) $stored[$r['week']] = $r;
    $challenges = null;
    for ($w = week_start($first); $w < $cur; $w = wk_add($w, 7)) {
        if (isset($stored[$w])) continue;
        $challenges ??= game_challenges($uid);
        $r = game_week_result($uid, $w, $s, $challenges);
        if (!$r['total']) continue;
        $row = ['user_id' => $uid, 'week' => $w, 'met' => $r['met'], 'total' => $r['total'], 'needed' => $r['needed'],
            'detail' => json_encode(array_map(fn($x) => ['id' => $x['id'], 'name' => $x['name'], 'met' => $x['met'], 'value' => $x['value'], 'needed' => $x['needed']], $r['items']))];
        try { db_insert('game_weeks', $row); } catch (Throwable $e) { /* another request stored it */ }
        $stored[$w] = $row;
    }
    ksort($stored);
    return array_values($stored);
}

/**
 * Plays the stored weeks forward: streak, passes, the run toward the next pass, and how each week ended.
 * $paused: weeks inside a sick or travelling pause, which neither count nor break anything.
 */
function game_streak(array $weeks, array $paused = []): array {
    $streak = 0; $passes = 0; $run = 0; $nextRunAt = 6; $pendingMiss = null; $prevPass = false;
    $marks = []; $events = [];
    foreach ($weeks as $wk) {
        $w = $wk['week'];
        if (in_array($w, $paused, true)) { $marks[$w] = 'paused'; continue; }
        $counted = (int) $wk['total'] > 0 && (int) $wk['met'] >= (int) $wk['needed'];
        if ($counted) {
            if ($pendingMiss) { $marks[$pendingMiss] = 'comeback'; $events[] = ['week' => $pendingMiss, 'kind' => 'comeback']; $pendingMiss = null; }
            $streak++; $run++; $prevPass = false;
            $marks[$w] = 'counted';
            if ((int) $wk['met'] === (int) $wk['total'] && $passes < PASS_CAP) { $passes++; $events[] = ['week' => $w, 'kind' => 'earned_perfect']; }
            if ($run === $nextRunAt) { $nextRunAt += 4; if ($passes < PASS_CAP) { $passes++; $events[] = ['week' => $w, 'kind' => 'earned_run']; } }
        } else {
            if ($pendingMiss) {
                // A second miss in a row ends the streak.
                $marks[$pendingMiss] = 'missed'; $marks[$w] = 'missed';
                $events[] = ['week' => $w, 'kind' => 'ended', 'streak' => $streak];
                $streak = 0; $run = 0; $nextRunAt = 6; $pendingMiss = null; $prevPass = false;
            } elseif ($passes > 0 && !$prevPass && $streak > 0) {
                $passes--; $prevPass = true; $marks[$w] = 'pass'; $events[] = ['week' => $w, 'kind' => 'used'];
            } elseif ($streak > 0) {
                $pendingMiss = $w; $marks[$w] = 'missed'; $prevPass = false;
            } else {
                $marks[$w] = 'missed'; $prevPass = false;
            }
        }
    }
    return ['streak' => $streak, 'passes' => $passes, 'run' => $run, 'next_run_at' => $nextRunAt, 'pending_miss' => $pendingMiss, 'marks' => $marks, 'events' => $events];
}

function game_paused_weeks(array $s): array {
    $until = $s['game']['pause_until'] ?? null;
    if (!$until || $until < game_today()) return [];
    return [week_start(game_today())];
}

/** Everything the Challenges tab and Today need. */
function game_state(int $uid, ?array $s = null): array {
    $s ??= get_settings($uid);
    $closed = game_closed_weeks($uid, $s);
    $st = game_streak($closed, game_paused_weeks($s));
    $cur = week_start(game_today());
    $week = game_challenges($uid) ? game_week_result($uid, $cur, $s) : null;
    // The last 12 weeks for the strip.
    $hist = [];
    for ($i = 11; $i >= 1; $i--) { $w = wk_add($cur, -7 * $i); $hist[] = ['week' => $w, 'mark' => $st['marks'][$w] ?? null]; }
    $hist[] = ['week' => $cur, 'mark' => 'now'];
    $streaks = [];
    foreach (game_challenges($uid) as $c) $streaks[$c['id']] = challenge_streak($closed, $c['id']);
    return ['week' => $week, 'streak' => $st['streak'], 'passes' => $st['passes'], 'pass_cap' => PASS_CAP, 'run' => $st['run'], 'next_run_at' => $st['next_run_at'],
        'comeback' => $st['pending_miss'] !== null && $st['pending_miss'] === wk_add($cur, -7), 'paused' => (bool) game_paused_weeks($s),
        'history' => $hist, 'events' => array_slice(array_reverse($st['events']), 0, 20), 'challenge_streaks' => $streaks, 'rule' => (int) ($s['game']['rule'] ?? 4)];
}

/** Weeks in a row one challenge was met, from its stored weeks (this week not included). */
function challenge_streak(array $closed, int $id): int {
    $n = 0;
    foreach (array_reverse($closed) as $wk) {
        $d = json_decode($wk['detail'] ?? '[]', true) ?: [];
        $x = array_values(array_filter($d, fn($i) => (int) $i['id'] === $id));
        if (!$x) break;
        if (!$x[0]['met']) break;
        $n++;
    }
    return $n;
}

/* ---------------- milestones ---------------- */

/** Every milestone: key, name, category, icon, threshold and how far along you are. */
function milestone_defs(int $uid, array $game): array {
    $out = [];
    $add = function (string $key, string $name, string $cat, string $icon, float $have, float $need, string $detail = '') use (&$out) {
        $out[] = ['key' => $key, 'name' => $name, 'category' => $cat, 'icon' => $icon, 'value' => round($have, 2), 'needed' => $need, 'pct' => (int) min(100, floor($have / $need * 100)), 'detail' => $detail];
    };
    $workouts = (int) q_val('SELECT COUNT(*) FROM workouts WHERE user_id = ?', [$uid]);
    foreach ([10, 25, 50, 100, 250, 500] as $n) $add("workouts_$n", "$n workouts", 'Consistency', 'train', $workouts, $n);
    $vol = (float) q_val('SELECT COALESCE(SUM(s.weight_kg * s.reps), 0) FROM workout_sets s JOIN workouts w ON w.id = s.workout_id WHERE w.user_id = ? AND s.warmup = 0 AND s.weight_kg > 0 AND s.reps > 0', [$uid]);
    $lbs = $vol * 2.20462;
    foreach ([100000 => '100k', 500000 => '500k', 1000000 => '1M', 2000000 => '2M'] as $n => $l) $add("volume_$l", "$l lb lifted", 'Strength', 'trophy', $lbs, $n);
    $bw = game_weight_on($uid, game_today());
    if ($bw) {
        foreach (['squat' => [1.0, 1.25, 1.5, 1.75, 2.0], 'bench' => [0.75, 1.0, 1.25, 1.5], 'deadlift' => [1.25, 1.5, 1.75, 2.0, 2.5]] as $lift => $tiers) {
            $ex = q_one("SELECT id, name FROM exercises WHERE (user_id = ? OR user_id IS NULL) AND LOWER(name) LIKE ? AND LOWER(name) NOT LIKE '%romanian%' AND LOWER(name) NOT LIKE '%split%' ORDER BY (LOWER(name) LIKE ?) DESC, id LIMIT 1",
                [$uid, "%$lift%", $lift === 'bench' ? 'bench press%' : ($lift === 'squat' ? 'back squat%' : 'deadlift%')]);
            if (!$ex) continue;
            $e = game_best_e1rm($uid, (int) $ex['id'], game_today()) ?? 0;
            foreach ($tiers as $t) $add("rel_{$lift}_" . str_replace('.', '_', (string) $t), "{$t}× bodyweight " . ($lift === 'bench' ? 'bench' : $lift), 'Strength', 'train', $e / $bw, $t, $ex['name']);
        }
    }
    foreach ([4, 8, 12, 26, 52] as $n) $add("streak_$n", "$n-week streak", 'Consistency', 'flame', (float) $game['streak'], $n);
    $logged = (int) q_val('SELECT COUNT(DISTINCT date) FROM diary_entries WHERE user_id = ?', [$uid]);
    foreach ([30, 100, 365] as $n) $add("logged_$n", "$n days logged", 'Food', 'food', $logged, $n);
    $fiber = (int) q_val('SELECT COUNT(*) FROM (SELECT date FROM diary_entries WHERE user_id = ? GROUP BY date HAVING SUM(fiber) >= 30) x', [$uid]);
    foreach ([30, 100] as $n) $add("fiber_$n", "$n days of 30 g fiber", 'Food', 'food', $fiber, $n);
    $circuits = (int) q_val("SELECT COUNT(*) FROM workouts WHERE user_id = ? AND blocks LIKE '%\"cid\"%'", [$uid]);
    foreach ([1, 10, 50] as $n) $add("circuits_$n", $n === 1 ? 'First circuit' : "$n circuits", 'Strength', 'train', $circuits, $n);
    $fasts = (int) q_val("SELECT COUNT(*) FROM fasts WHERE user_id = ? AND source != 'void' AND end_at IS NOT NULL AND end_at - start_at >= target_min * 60", [$uid]);
    foreach ([1, 10, 50, 100] as $n) $add("fasts_$n", $n === 1 ? 'First fast at goal' : "$n fasts at goal", 'Fasting', 'timer', $fasts, $n);
    // Each finished fasting goal is a badge of its own.
    foreach (q_all("SELECT id, name, reward, finished_on FROM goals WHERE user_id = ? AND kind = 'goal' AND status = 'hit' AND metric LIKE 'fast_%'", [$uid]) as $fg)
        $add("fastgoal_{$fg['id']}", $fg['name'], 'Fasting', 'timer', 1, 1, $fg['reward'] ? "Reward: {$fg['reward']}" : '');
    $hit = (int) q_val("SELECT COUNT(*) FROM goals WHERE user_id = ? AND kind = 'goal' AND status = 'hit'", [$uid]);
    foreach ([1, 5, 10] as $n) $add("goals_$n", $n === 1 ? 'First goal hit' : "$n goals hit", 'Consistency', 'target', $hit, $n);
    // Weigh-in streak: days in a row up to today (or yesterday).
    $dates = array_flip(array_column(q_all('SELECT date FROM weights WHERE user_id = ? AND date >= ?', [$uid, wk_add(game_today(), -400)]), 'date'));
    $d = isset($dates[game_today()]) ? game_today() : wk_add(game_today(), -1); $ws = 0;
    while (isset($dates[$d])) { $ws++; $d = wk_add($d, -1); }
    foreach ([30, 60, 100] as $n) $add("weighin_$n", "$n-day weigh-in streak", 'Body', 'weight', $ws, $n);
    $first = q_one('SELECT date FROM weights WHERE user_id = ? ORDER BY date LIMIT 1', [$uid]);
    if ($first && $bw) {
        $start = game_weight_on($uid, wk_add($first['date'], 6));
        $lost = $start ? ($start - $bw) * 2.20462 : 0;
        foreach ([5, 10, 20, 30] as $n) $add("lost_$n", "$n lb down", 'Body', 'weight', max(0, $lost), $n);
    }
    return $out;
}

/** Saves milestones reached for the first time; returns all definitions with earned dates. */
function milestones_sync(int $uid, ?array $game = null): array {
    $game ??= game_state($uid);
    $have = [];
    foreach (q_all('SELECT mkey, date, seen FROM milestones WHERE user_id = ?', [$uid]) as $r) $have[$r['mkey']] = $r;
    $defs = milestone_defs($uid, $game);
    $new = [];
    foreach ($defs as &$m) {
        if (!isset($have[$m['key']]) && $m['value'] >= $m['needed']) {
            try { db_insert('milestones', ['user_id' => $uid, 'mkey' => $m['key'], 'date' => game_today(), 'detail' => json_encode(['name' => $m['name']]), 'seen' => 0]); } catch (Throwable $e) {}
            $have[$m['key']] = ['date' => game_today(), 'seen' => 0];
            $new[] = $m['key'];
        }
        $m['earned'] = $have[$m['key']]['date'] ?? null;
        $m['seen'] = isset($have[$m['key']]) ? (bool) $have[$m['key']]['seen'] : null;
    }
    unset($m);
    return ['milestones' => $defs, 'new' => $new];
}

/* ---------------- routes ---------------- */

function route_game(int $uid, string $m) {
    $s = get_settings($uid);
    $goals = array_map(fn($g) => goal_status($uid, $g), array_map('goal_row_out', q_all("SELECT * FROM goals WHERE user_id = ? AND kind = 'goal' ORDER BY (status = 'active') DESC, sort, end_date, id", [$uid])));
    $state = game_state($uid, $s);
    return ['on' => (bool) $s['game']['on'], 'goals' => $goals, 'challenges' => game_challenges($uid), 'state' => $state];
}

function route_game_goal(int $uid, string $m) {
    $g = q_one('SELECT * FROM goals WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    if (!$g) fail(404, 'Not found');
    return ['goal' => goal_status($uid, goal_row_out($g))];
}

function route_game_save(int $uid, string $m) {
    $kind = (string) param('kind');
    if (!in_array($kind, ['goal', 'challenge'], true)) fail(400, 'Unknown type');
    $metric = (string) param('metric');
    if (!in_array($metric, $kind === 'goal' ? GOAL_METRICS : CHALLENGE_METRICS, true)) fail(400, 'Unknown measure');
    $ref = param('ref');
    $ref = $ref === null || $ref === '' ? null : mb_substr((string) $ref, 0, 80);
    if ($metric === 'lift' && !q_one('SELECT id FROM exercises WHERE id = ? AND (user_id = ? OR user_id IS NULL)', [(int) $ref, $uid])) fail(400, 'Pick an exercise');
    if (in_array($metric, ['habit_count', 'habit_days'], true) && !q_one('SELECT id FROM habits WHERE id = ? AND user_id = ?', [(int) $ref, $uid])) fail(400, 'Pick a habit');
    if ($metric === 'circuit' && !preg_match('/^[a-f0-9]{12}$/', (string) $ref)) fail(400, 'Pick a circuit');
    if ($metric === 'measurement' && !in_array($ref, MEASUREMENT_KINDS, true)) fail(400, 'Pick a measurement');
    $data = [
        'kind' => $kind, 'metric' => $metric, 'ref' => $ref,
        'name' => mb_substr(trim((string) param('name', '')), 0, 120) ?: 'Untitled',
        'unit' => param('unit') ? mb_substr((string) param('unit'), 0, 16) : null,
        'threshold' => opt_num('threshold'), 'per_week' => $kind === 'challenge' ? max(1, min(7, (float) param('per_week', 1))) : null,
        'counts' => $kind === 'challenge' ? (param('counts', true) ? 1 : 0) : 0,
        'show_today' => param('show_today', true) ? 1 : 0,
        'reward' => param('reward') !== null ? (mb_substr(trim((string) param('reward')), 0, 120) ?: null) : null,
    ];
    if ($kind === 'goal') {
        $data['target'] = req_num('target');
        $data['start_date'] = param('start_date') ? req_date('start_date') : game_today();
        $data['end_date'] = req_date('end_date');
        if ($data['end_date'] <= $data['start_date']) fail(400, 'The end date must be after the start');
        $data['start_value'] = opt_num('start_value');
    } else {
        $data['start_date'] = param('start_date') ? req_date('start_date') : week_start(game_today());
        $data['end_date'] = null; $data['target'] = null;
    }
    $id = (int) param('id', 0);
    if ($id && ($old = q_one('SELECT * FROM goals WHERE id = ? AND user_id = ?', [$id, $uid]))) {
        unset($data['kind']);
        if ($old['kind'] === 'challenge') unset($data['start_date']);
        db_update('goals', $data, ['id' => $id]);
    } else {
        if ($kind === 'challenge' && (int) q_val("SELECT COUNT(*) FROM goals WHERE user_id = ? AND kind = 'challenge' AND status = 'active'", [$uid]) >= 6) fail(400, 'Up to 6 challenges at a time');
        if ($kind === 'goal' && $data['start_value'] === null) $data['start_value'] = str_starts_with($metric, 'fast_') ? 0.0 : goal_value($uid, $data + ['id' => 0], $data['start_date']);
        $id = db_insert('goals', $data + ['user_id' => $uid, 'status' => 'active', 'sort' => (int) q_val('SELECT COALESCE(MAX(sort), 0) + 1 FROM goals WHERE user_id = ?', [$uid]), 'created_at' => time()]);
    }
    return ['id' => $id] + route_game($uid, 'GET');
}

function route_game_end(int $uid, string $m) {
    q("UPDATE goals SET status = 'ended', finished_on = ? WHERE id = ? AND user_id = ?", [game_today(), (int) req_num('id'), $uid]);
    return route_game($uid, 'GET');
}

function route_game_delete(int $uid, string $m) {
    q('DELETE FROM goals WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    return route_game($uid, 'GET');
}

function route_game_reorder(int $uid, string $m) {
    foreach (array_values((array) param('ids', [])) as $i => $id) q('UPDATE goals SET sort = ? WHERE id = ? AND user_id = ?', [$i, (int) $id, $uid]);
    return ['ok' => true];
}

function route_milestones(int $uid, string $m) {
    return milestones_sync($uid);
}

function route_milestones_seen(int $uid, string $m) {
    q('UPDATE milestones SET seen = 1 WHERE user_id = ?', [$uid]);
    return ['ok' => true];
}

/* ---------------- alerts ---------------- */

/**
 * Game pushes, each at most once a day: streak at risk (Friday 18:00, only when the week can still count),
 * week counted (Sunday 18:00), new milestones (on the next tick after earning), goal pace (Monday 08:00, only when behind).
 */
function game_reminders(int $uid, array $s, int $now, callable $isDue, callable $send, callable $mark): void {
    $g = $s['game'];
    $dow = (int) date('w', $now);
    if (game_paused_weeks($s)) return;
    $state = null;
    $getState = function () use (&$state, $uid, $s) { return $state ??= game_state($uid, $s); };
    if ($g['streak_alert'] && $dow === 5 && $isDue('game_risk', '18:00')) {
        $st = $getState(); $w = $st['week'];
        if ($w && $w['total'] && $w['met'] < $w['needed'] && $w['possible']) {
            $left = array_values(array_filter($w['items'], fn($x) => $x['counts'] && !$x['met'] && $x['possible']));
            $first = $left[0] ?? null;
            $what = $first ? ($first['metric'] === 'steps_avg' ? 'steps' : strtolower($first['name'])) : 'a challenge';
            $send('game_risk', ['title' => 'Streak at risk', 'body' => ($w['needed'] - $w['met']) . ' more challenge' . ($w['needed'] - $w['met'] === 1 ? '' : 's') . " to keep your {$st['streak']}-week streak. Next up: $what."
                . ($st['passes'] ? " You have {$st['passes']} pass" . ($st['passes'] > 1 ? 'es' : '') . ' saved.' : ''), 'url' => '#/goals/challenges']);
        } else $mark('game_risk');
    }
    if ($g['week_alert'] && $dow === 0 && $isDue('game_week', '18:00')) {
        $st = $getState(); $w = $st['week'];
        if ($w && $w['total'] && $w['met'] >= $w['needed']) {
            $toPass = $st['next_run_at'] - $st['run'] - 1;
            $send('game_week', ['title' => 'Week counted', 'body' => "{$w['met']} of {$w['total']} challenges met. " . ($st['streak'] + 1) . ' weeks in a row' . ($toPass > 0 ? ", $toPass more to your next pass." : '.'), 'url' => '#/goals/challenges']);
        } else $mark('game_week');
    }
    if ($g['milestone_alert'] && $isDue('game_milestone', date('H:i', $now))) {
        $r = milestones_sync($uid, $getState());
        if ($r['new']) {
            $names = array_values(array_map(fn($m) => $m['name'], array_filter($r['milestones'], fn($m) => in_array($m['key'], $r['new'], true))));
            $send('game_milestone', ['title' => 'New milestone', 'body' => implode(', ', array_slice($names, 0, 3)) . '. Tap to see it.', 'url' => '#/milestones']);
        }
    }
    if ($g['pace_alert'] && $dow === 1 && $isDue('game_pace', '08:00')) {
        $behind = [];
        foreach (q_all("SELECT * FROM goals WHERE user_id = ? AND kind = 'goal' AND status = 'active'", [$uid]) as $row) {
            $x = goal_status($uid, goal_row_out($row));
            if ($x['state'] === 'behind') $behind[] = $x['name'];
        }
        if ($behind) $send('game_pace', ['title' => 'Goal pace', 'body' => implode(', ', array_slice($behind, 0, 2)) . (count($behind) > 2 ? ' and more are' : (count($behind) > 1 ? ' are' : ' is')) . ' behind pace. Tap for what it takes to catch up.', 'url' => '#/goals']);
        else $mark('game_pace');
    }
}
