<?php
// Monthly and yearly reviews: training, records, strength gains, health changes and challenge weeks for any period.
// Food and weight come from the summary the app already has; this adds what only the server can count.

function review_training(int $uid, string $from, string $to): array {
    $w = q_all('SELECT id, date FROM workouts WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $from, $to]);
    $vol = (float) q_val('SELECT COALESCE(SUM(s.weight_kg * s.reps), 0) FROM workout_sets s JOIN workouts w ON w.id = s.workout_id WHERE w.user_id = ? AND w.date BETWEEN ? AND ?
        AND s.warmup = 0 AND s.weight_kg > 0 AND s.reps > 0', [$uid, $from, $to]);
    $cardio = cardio_sessions($uid, $from, $to);
    $weeks = [];
    foreach ($w as $x) { $ws = week_start($x['date']); $weeks[$ws] = ($weeks[$ws] ?? 0) + 1; }
    ksort($weeks);
    return ['workouts' => count($w), 'volume_kg' => round($vol), 'cardio_sessions' => count($cardio),
        'cardio_m' => round(array_sum(array_map(fn($c) => (float) ($c['distance_m'] ?? 0), $cardio))), 'per_week' => $weeks];
}

/** Best estimated max per exercise in the first and last month of the period, biggest gains first. */
function review_lifts(int $uid, string $from, string $to): array {
    $rows = q_all('SELECT s.exercise_id, e.name, w.date, s.weight_kg, s.reps FROM workout_sets s JOIN workouts w ON w.id = s.workout_id JOIN exercises e ON e.id = s.exercise_id
        WHERE w.user_id = ? AND w.date BETWEEN ? AND ? AND s.warmup = 0 AND s.round_no IS NULL AND s.weight_kg > 0 AND s.reps > 0 ORDER BY w.date', [$uid, $from, $to]);
    $by = [];
    foreach ($rows as $r) $by[(int) $r['exercise_id']]['name'] = $r['name'];
    foreach ($rows as $r) {
        $e = (float) $r['weight_kg'] * (1 + min((int) $r['reps'], 12) / 30);
        $x = &$by[(int) $r['exercise_id']];
        $x['first_date'] ??= $r['date'];
        $x['last_date'] = $r['date'];
        $x['pts'][] = [$r['date'], $e];
        unset($x);
    }
    $out = [];
    foreach ($by as $id => $x) {
        if (empty($x['pts'])) continue;
        $early = array_filter($x['pts'], fn($p) => $p[0] <= date('Y-m-d', strtotime($x['first_date'] . ' +30 days')));
        $late = array_filter($x['pts'], fn($p) => $p[0] >= date('Y-m-d', strtotime($x['last_date'] . ' -30 days')));
        $a = max(array_column($early, 1)); $b = max(array_column($late, 1));
        if ($x['last_date'] === $x['first_date'] || count($x['pts']) < 3) continue;
        $out[] = ['exercise_id' => $id, 'name' => $x['name'], 'from_kg' => round($a, 1), 'to_kg' => round($b, 1), 'change_kg' => round($b - $a, 1)];
    }
    usort($out, fn($p, $q) => $q['change_kg'] <=> $p['change_kg']);
    return array_slice($out, 0, 6);
}

function review_first_last(array $rows, string $key = 'value'): ?array {
    if (!$rows) return null;
    return ['first' => (float) $rows[0][$key], 'last' => (float) $rows[count($rows) - 1][$key], 'first_date' => $rows[0]['date'], 'last_date' => $rows[count($rows) - 1]['date'], 'n' => count($rows)];
}

function route_review(int $uid, string $m) {
    $from = req_date('from');
    $to = req_date('to');
    if ($to < $from) fail(400, 'The period ends before it starts');
    if ((strtotime($to) - strtotime($from)) / 86400 > 400) fail(400, 'Up to about a year at a time');
    $days = (int) round((strtotime("$to 12:00") - strtotime("$from 12:00")) / 86400) + 1;
    $pFrom = date('Y-m-d', strtotime("$from 12:00 -$days days"));
    $pTo = date('Y-m-d', strtotime("$from 12:00 -1 day"));
    $records = array_values(array_filter(route_training_records($uid, 'GET')['records'] ?? [], fn($r) => $r['date'] >= $from && $r['date'] <= $to));
    $bp = q_all("SELECT date, value, value2 FROM measurements WHERE user_id = ? AND kind = 'bp' AND date BETWEEN ? AND ? ORDER BY date", [$uid, $from, $to]);
    $bpAvg = fn($rs) => $rs ? [round(array_sum(array_column($rs, 'value')) / count($rs)), round(array_sum(array_column($rs, 'value2')) / count($rs))] : null;
    $firstMonth = array_values(array_filter($bp, fn($r) => $r['date'] <= date('Y-m-d', strtotime("$from +30 days"))));
    $lastMonth = array_values(array_filter($bp, fn($r) => $r['date'] >= date('Y-m-d', strtotime("$to -30 days"))));
    $prevBp = q_all("SELECT date, value, value2 FROM measurements WHERE user_id = ? AND kind = 'bp' AND date BETWEEN ? AND ? ORDER BY date", [$uid, $pFrom, $pTo]);
    $waist = q_all("SELECT date, value FROM measurements WHERE user_id = ? AND kind = 'waist' AND date BETWEEN ? AND ? ORDER BY date", [$uid, $from, $to]);
    $prevWaist = q_val("SELECT value FROM measurements WHERE user_id = ? AND kind = 'waist' AND date < ? ORDER BY date DESC LIMIT 1", [$uid, $from]);
    $labs = [];
    foreach (q_all('SELECT marker, date, value, unit, ref_low, ref_high FROM labs WHERE user_id = ? AND date <= ? ORDER BY date', [$uid, $to]) as $l) $labs[$l['marker']][] = $l;
    $labChanges = [];
    foreach ($labs as $mk => $rs) {
        $in = array_values(array_filter($rs, fn($r) => $r['date'] >= $from));
        if (!$in) continue;
        $before = array_values(array_filter($rs, fn($r) => $r['date'] < $from));
        $labChanges[] = ['marker' => $mk, 'unit' => $in[0]['unit'], 'from' => $before ? (float) end($before)['value'] : (count($in) > 1 ? (float) $in[0]['value'] : null), 'to' => (float) end($in)['value'],
            'ref_low' => $in[0]['ref_low'] === null ? null : (float) $in[0]['ref_low'], 'ref_high' => $in[0]['ref_high'] === null ? null : (float) $in[0]['ref_high']];
    }
    $rhr = whoop_enabled() ? q_all('SELECT date, rhr AS value FROM whoop_daily WHERE user_id = ? AND date BETWEEN ? AND ? AND rhr IS NOT NULL ORDER BY date', [$uid, $from, $to]) : [];
    $avgOf = fn($rs) => $rs ? round(array_sum(array_column($rs, 'value')) / count($rs)) : null;
    $rhrFirst = array_values(array_filter($rhr, fn($r) => $r['date'] <= date('Y-m-d', strtotime("$from +30 days"))));
    $rhrLast = array_values(array_filter($rhr, fn($r) => $r['date'] >= date('Y-m-d', strtotime("$to -30 days"))));
    $foods = q_all('SELECT name, COUNT(*) n FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY name ORDER BY n DESC LIMIT 5', [$uid, $from, $to]);
    // Challenge weeks inside the period, with how each ended.
    $weeks = [];
    if (function_exists('game_state')) {
        $s = get_settings($uid);
        $closed = game_closed_weeks($uid, $s);
        $st = game_streak($closed, game_paused_weeks($s));
        foreach ($closed as $w) if ($w['week'] >= week_start($from) && $w['week'] <= $to) $weeks[] = ['week' => $w['week'], 'met' => (int) $w['met'], 'total' => (int) $w['total'], 'mark' => $st['marks'][$w['week']] ?? null];
    }
    $ms = q_all('SELECT mkey, date, detail FROM milestones WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date', [$uid, $from, $to]);
    $weighDays = array_column(q_all('SELECT date FROM weights WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date', [$uid, $from, $to]), 'date');
    $longest = 0; $run = 0; $prev = null;
    foreach ($weighDays as $d) { $run = $prev && $d === date('Y-m-d', strtotime("$prev 12:00 +1 day")) ? $run + 1 : 1; $longest = max($longest, $run); $prev = $d; }
    return [
        'from' => $from, 'to' => $to, 'prev_from' => $pFrom, 'prev_to' => $pTo,
        'training' => review_training($uid, $from, $to), 'prev_training' => review_training($uid, $pFrom, $pTo),
        'records' => $records, 'lifts' => $days > 60 ? review_lifts($uid, $from, $to) : [],
        'bp' => ['avg' => $bpAvg($bp), 'n' => count($bp), 'first' => $bpAvg($firstMonth), 'last' => $bpAvg($lastMonth), 'prev_avg' => $bpAvg($prevBp)],
        'waist' => (review_first_last($waist) ?? []) + ['before' => $prevWaist === null || $prevWaist === false ? null : (float) $prevWaist],
        'labs' => $labChanges, 'rhr' => ['first' => $avgOf($rhrFirst), 'last' => $avgOf($rhrLast), 'avg' => $avgOf($rhr)],
        'top_foods' => array_map(fn($f) => ['name' => $f['name'], 'n' => (int) $f['n']], $foods),
        'weeks' => $weeks, 'milestones' => array_map(fn($x) => ['key' => $x['mkey'], 'date' => $x['date'], 'name' => json_decode($x['detail'] ?? '{}', true)['name'] ?? $x['mkey']], $ms),
        'weigh_in_streak' => $longest,
    ];
}
