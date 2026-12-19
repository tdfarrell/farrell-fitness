<?php
// Patterns from what you log during the day plus WHOOP (or Apple Health when it's on): fueling around lifting, the day after
// drinking, resting heart rate against your normal, stalled lifts, strength for your bodyweight,
// active minutes, and cardio fitness markers. One route returns all of it for the screens that use it.

/** Age, max heart rate and resting heart rate used to turn heart rate into effort. */
function hr_profile(int $uid, ?array $s = null): array {
    $s ??= get_settings($uid);
    $age = max(14, min(100, (int) date('Y') - (int) ($s['birth_year'] ?? 1985)));
    $max = $s['max_hr'] ?? null;
    $vals = array_values(array_filter(array_map(fn($r) => $r['rhr'], health_daily_between($uid, date('Y-m-d', strtotime('-30 days')), today())), fn($v) => $v !== null));
    return [
        'age' => $age, 'sex' => $s['sex'] ?? 'male',
        'max_hr' => $max ? (int) $max : (int) round(208 - 0.7 * $age), 'max_hr_source' => $max ? 'yours' : 'age',
        'rest_hr' => $vals ? round(median($vals)) : 60.0, 'rest_hr_source' => $vals ? '30-day' : 'default',
        'hr_meds' => !empty($s['hr_meds']),
    ];
}

function median(array $v): ?float {
    $v = array_values(array_filter($v, fn($x) => $x !== null));
    if (!$v) return null;
    sort($v);
    $n = count($v);
    return $n % 2 ? (float) $v[intdiv($n, 2)] : ($v[$n / 2 - 1] + $v[$n / 2]) / 2;
}
function percentile(array $v, float $p): ?float {
    $v = array_values(array_filter($v, fn($x) => $x !== null));
    if (!$v) return null;
    sort($v);
    $i = ($p / 100) * (count($v) - 1);
    $lo = (int) floor($i); $hi = (int) ceil($i);
    return $v[$lo] + ($v[$hi] - $v[$lo]) * ($i - $lo);
}
function mean_of(array $v): ?float { $v = array_values(array_filter($v, fn($x) => $x !== null)); return $v ? array_sum($v) / count($v) : null; }

/** Heart rate reserve fraction (0 at rest, 1 at max). */
function hrr_frac(float $bpm, array $p): float {
    $span = max(20, $p['max_hr'] - $p['rest_hr']);
    return max(0.0, min(1.0, ($bpm - $p['rest_hr']) / $span));
}

/** Trend weight on a date: the mean of weigh-ins in the 7 days up to it, or the latest before it. */
function weight_near(array $weights, string $date): ?float {
    $from = date('Y-m-d', strtotime("$date 12:00 -6 days"));
    $win = []; $last = null;
    foreach ($weights as $d => $kg) { if ($d > $date) break; $last = $kg; if ($d >= $from) $win[] = $kg; }
    return $win ? array_sum($win) / count($win) : $last;
}

/**
 * Workouts with their start and end, top sets and a performance index: how each lift's best set
 * compared with that lift's usual (the median of its previous 8 weeks), averaged over the session.
 */
function sessions_with_performance(int $uid, string $from, string $to): array {
    $rows = q_all('SELECT w.id, w.date, w.name, w.duration_min, w.effort, w.started_at, w.created_at, s.exercise_id, s.reps, s.weight_kg, s.warmup, s.round_no, e.kind, e.name AS ex, e.equipment
        FROM workouts w LEFT JOIN workout_sets s ON s.workout_id = w.id LEFT JOIN exercises e ON e.id = s.exercise_id
        WHERE w.user_id = ? AND w.date <= ? ORDER BY w.date, w.id', [$uid, $to]);
    $ws = []; $history = [];
    foreach ($rows as $r) {
        $id = (int) $r['id'];
        if (!isset($ws[$id])) {
            $dur = $r['duration_min'] !== null ? (int) $r['duration_min'] : 60;
            $start = $r['started_at'] !== null ? (int) $r['started_at'] : (int) $r['created_at'] - $dur * 60;
            $ws[$id] = ['id' => $id, 'date' => $r['date'], 'name' => $r['name'], 'effort' => $r['effort'] === null ? null : (int) $r['effort'],
                'duration_min' => $dur, 'start' => $start, 'end' => $start + $dur * 60, 'top' => []];
        }
        if ($r['exercise_id'] === null || $r['warmup'] || !empty($r['round_no']) || !kind_in_volume($r['kind'])) continue;
        $e = e1rm_kg($r['weight_kg'] === null ? null : (float) $r['weight_kg'], $r['reps'] === null ? null : (int) $r['reps']);
        if ($e === null) continue;
        $x = (int) $r['exercise_id'];
        $ws[$id]['top'][$x] = max($ws[$id]['top'][$x] ?? 0, $e);
        $ws[$id]['names'][$x] = $r['ex'];
        $ws[$id]['equip'][$x] = $r['equipment'];
    }
    foreach ($ws as &$w) {
        $rel = [];
        foreach ($w['top'] as $x => $e) {
            $prior = array_filter($history[$x] ?? [], fn($h) => $h[0] < $w['date'] && $h[0] >= date('Y-m-d', strtotime($w['date'] . ' -56 days')));
            if (count($prior) >= 2) $rel[] = $e / median(array_column($prior, 1)) - 1;
            $history[$x][] = [$w['date'], $e];
        }
        $w['perf'] = $rel ? array_sum($rel) / count($rel) : null;
    }
    unset($w);
    return ['sessions' => array_values(array_filter($ws, fn($w) => $w['date'] >= $from)), 'history' => $history];
}

function route_insights_daytime(int $uid, string $m) {
    $s = get_settings($uid);
    $today = today();
    $from90 = date('Y-m-d', strtotime("$today -90 days"));
    $from84 = date('Y-m-d', strtotime("$today -83 days"));
    $prof = hr_profile($uid, $s);
    $perf = sessions_with_performance($uid, $from90, $today);
    $sessions = $perf['sessions'];
    $liftDays = array_flip(array_column($sessions, 'date'));

    // Food by day and by meal, finished days only (today and left-out days don't count).
    $entries = q_all('SELECT e.date, e.meal, e.kcal, e.protein, e.carbs, e.fat, e.fiber, e.created_at FROM diary_entries e
        LEFT JOIN days d ON d.user_id = e.user_id AND d.date = e.date
        WHERE e.user_id = ? AND e.date BETWEEN ? AND ? AND e.date < ? AND COALESCE(d.status, \'auto\') <> \'exclude\'', [$uid, $from90, $today, $today]);
    $day = []; $meals = [];
    foreach ($entries as $e) {
        $d = &$day[$e['date']];
        $d ??= ['kcal' => 0, 'protein' => 0, 'carbs' => 0, 'fat' => 0, 'fiber' => 0];
        foreach (['kcal', 'protein', 'carbs', 'fat', 'fiber'] as $k) $d[$k] += (float) $e[$k];
        unset($d);
        $meals[$e['date']][$e['meal']] = ($meals[$e['date']][$e['meal']] ?? 0) + (float) $e['protein'];
    }
    $avgOf = function (array $dates) use ($day) {
        $out = [];
        foreach (['kcal', 'protein', 'carbs', 'fat', 'fiber'] as $k) $out[$k] = ($v = mean_of(array_map(fn($d) => $day[$d][$k], $dates))) === null ? null : round($v);
        return $out + ['days' => count($dates)];
    };
    $logged = array_keys($day);
    $liftLogged = array_values(array_filter($logged, fn($d) => isset($liftDays[$d])));
    $restLogged = array_values(array_filter($logged, fn($d) => !isset($liftDays[$d])));

    // Protein by meal, in your meal order.
    $byMeal = [];
    foreach ($s['meals'] as $mName) {
        $vals = array_values(array_filter(array_map(fn($d) => $meals[$d][$mName] ?? null, $logged), fn($v) => $v !== null));
        if (count($vals) >= 3) $byMeal[] = ['meal' => $mName, 'protein' => round(array_sum($vals) / count($vals)), 'days' => count($vals)];
    }

    // Around lifting: carbs logged in the 3 hours before, protein within 2 hours after, caffeine before.
    $timed = q_all('SELECT date, carbs, protein, created_at FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $from90, $today]);
    $caff = q_all("SELECT logged_at, amount FROM drinks WHERE user_id = ? AND kind = 'caffeine' AND date BETWEEN ? AND ?", [$uid, $from90, $today]);
    $buckets = ['low' => [], 'mid' => [], 'high' => []]; $caffYes = []; $caffNo = []; $post = [];
    foreach ($sessions as $w) {
        $carbs = 0; $protAfter = 0; $mg = 0;
        foreach ($timed as $e) {
            $t = (int) $e['created_at'];
            if ($t >= $w['start'] - 3 * 3600 && $t <= $w['start']) $carbs += (float) $e['carbs'];
            if ($t >= $w['end'] && $t <= $w['end'] + 2 * 3600) $protAfter += (float) $e['protein'];
        }
        foreach ($caff as $c) if ((int) $c['logged_at'] >= $w['start'] - 3 * 3600 && (int) $c['logged_at'] <= $w['start']) $mg += (float) $c['amount'];
        if ($w['date'] < $today || $w['end'] + 2 * 3600 < time()) $post[] = ['date' => $w['date'], 'had' => $protAfter >= 20];
        if ($w['perf'] === null) continue;
        $buckets[$carbs < 20 ? 'low' : ($carbs < 40 ? 'mid' : 'high')][] = $w['perf'];
        if ($mg >= 100) $caffYes[] = $w['perf']; else $caffNo[] = $w['perf'];
    }
    $b = fn($list) => ['n' => count($list), 'pct' => $list ? round(array_sum($list) / count($list) * 100, 1) : null];
    $post = array_slice($post, -12);

    // The day after drinking: 3+ drinks against 0 or 1.
    $drinks = drinks_by_day($uid, $from90, $today, $s['drinks']['caffeine_cutoff']);
    $ah = health_daily_between($uid, date('Y-m-d', strtotime("$today -400 days")), $today);
    $sessByDate = [];
    foreach ($sessions as $w) $sessByDate[$w['date']][] = $w;
    $after = ['heavy' => ['rhr' => [], 'effort' => [], 'perf' => [], 'nights' => 0], 'light' => ['rhr' => [], 'effort' => [], 'perf' => [], 'nights' => 0]];
    for ($d = $from90; $d < $today; $d = date('Y-m-d', strtotime("$d 12:00 +1 day"))) {
        $n = $drinks[$d]['alcohol'] ?? 0;
        $g = $n >= 3 ? 'heavy' : ($n <= 1 ? 'light' : null);
        if (!$g) continue;
        $next = date('Y-m-d', strtotime("$d 12:00 +1 day"));
        $after[$g]['nights']++;
        if (isset($ah[$next]['rhr'])) $after[$g]['rhr'][] = $ah[$next]['rhr'];
        foreach ($sessByDate[$next] ?? [] as $w) { if ($w['effort'] !== null) $after[$g]['effort'][] = $w['effort']; if ($w['perf'] !== null) $after[$g]['perf'][] = $w['perf']; }
    }
    $sum = fn($x) => ['nights' => $x['nights'], 'rhr' => ($v = mean_of($x['rhr'])) === null ? null : round($v, 1), 'rhr_n' => count($x['rhr']),
        'effort' => ($v = mean_of($x['effort'])) === null ? null : round($v, 1), 'effort_n' => count($x['effort']),
        'perf' => ($v = mean_of($x['perf'])) === null ? null : round($v * 100, 1), 'perf_n' => count($x['perf'])];

    // Resting heart rate: the last 30 days against your normal (the middle half of the 60 days before the last 10).
    $rhr30 = [];
    for ($i = 29; $i >= 0; $i--) { $d = date('Y-m-d', strtotime("$today 12:00 -$i days")); $rhr30[] = ['date' => $d, 'rhr' => $ah[$d]['rhr'] ?? null]; }
    $base = [];
    for ($i = 10; $i < 70; $i++) { $d = date('Y-m-d', strtotime("$today 12:00 -$i days")); if (isset($ah[$d]['rhr'])) $base[] = $ah[$d]['rhr']; }
    $recent = array_values(array_filter(array_map(fn($x) => $x['rhr'], array_slice($rhr30, -10)), fn($v) => $v !== null));
    $normal = count($base) >= 14 ? ['low' => round(percentile($base, 25)), 'high' => round(percentile($base, 75)), 'median' => round(median($base))] : null;
    $rhrNow = $ah[$today]['rhr'] ?? ($recent ? end($recent) : null);
    $elevated = $normal && count($recent) >= 5 && mean_of(array_slice($recent, -7)) >= $normal['high'] + 1.5;

    // Lifts: stalled (no new best in the last 3 sessions) and strength for your bodyweight.
    $weights = [];
    foreach (q_all('SELECT date, weight_kg FROM weights WHERE user_id = ? ORDER BY date', [$uid]) as $r) $weights[$r['date']] = (float) $r['weight_kg'];
    $names = []; $equip = [];
    foreach ($sessions as $w) foreach ($w['names'] ?? [] as $x => $n) { $names[$x] = $n; $equip[$x] = $w['equip'][$x] ?? null; }
    $stalled = []; $lifts = [];
    foreach ($perf['history'] as $x => $hist) {
        $recentH = array_values(array_filter($hist, fn($h) => $h[0] >= date('Y-m-d', strtotime("$today -60 days"))));
        if (count($hist) >= 4 && count($recentH) >= 3) {
            $last3 = array_slice($hist, -3); $before = array_slice($hist, 0, -3);
            $bestBefore = max(array_column($before, 1)); $bestLast = max(array_column($last3, 1));
            if ($bestLast <= $bestBefore * 1.005) $stalled[] = ['exercise_id' => $x, 'name' => $names[$x] ?? null, 'sessions' => 3, 'e1rm_kg' => round($bestBefore, 1), 'since' => $last3[0][0]];
        }
        // Strength for your weight follows the big lifts: barbell and trap bar first, then the heaviest.
        if (count($recentH) >= 2) $lifts[$x] = (in_array($equip[$x] ?? '', ['Barbell', 'Trap bar'], true) ? 100000 : 0) + max(array_column($hist, 1));
    }
    arsort($lifts);
    $rel = [];
    foreach (array_slice(array_keys($lifts), 0, 3, true) as $x) {
        $series = [];
        for ($k = 5; $k >= 0; $k--) {
            $end = date('Y-m-d', strtotime("$today 12:00 -" . ($k * 7) . ' days'));
            $win = array_filter($perf['history'][$x], fn($h) => $h[0] <= $end && $h[0] > date('Y-m-d', strtotime("$end 12:00 -28 days")));
            $kg = weight_near($weights, $end);
            $series[] = $win && $kg ? round(max(array_column($win, 1)) / $kg, 3) : null;
        }
        $last = array_values(array_filter($series, fn($v) => $v !== null));
        $best = max(array_column($perf['history'][$x], 1));
        $rel[] = ['exercise_id' => $x, 'name' => $names[$x] ?? null, 'e1rm_kg' => round($best, 1), 'ratio' => $last ? end($last) : null,
            'change_pct' => count($last) >= 2 && $last[0] ? round((end($last) / $last[0] - 1) * 100, 1) : null, 'series' => $series];
    }
    $trendKg = weight_near($weights, $today);
    $kg6 = weight_near($weights, date('Y-m-d', strtotime("$today -42 days")));

    // Active minutes this week (Monday on): Apple exercise minutes, vigorous from heart rate at 60%+ of your reserve.
    $ws = week_start($today);
    $whoopDay = [];
    foreach (whoop_workouts_for_load($uid, $ws, $today) as $w) $whoopDay[$w['date']][] = $w;
    $week = [];
    for ($i = 0; $i < 7; $i++) {
        $d = date('Y-m-d', strtotime("$ws 12:00 +$i days"));
        $mins = $ah[$d]['exercise_min'] ?? null;
        $vig = 0;
        if ($d <= $today) {
            foreach (hr_between($uid, strtotime("$d 00:00"), strtotime("$d 23:59:59")) as $bpm) if (hrr_frac($bpm, $prof) >= 0.6) $vig++;
            // WHOOP: minutes from each workout's heart rate zones.
            if (!apple_health_enabled()) foreach ($whoopDay[$d] ?? [] as $w) foreach (zone_minutes($w['zones'] ?? [], $prof) as $bpm) if (hrr_frac($bpm, $prof) >= 0.6) $vig++;
        }
        $vig = $mins !== null ? min($vig, (int) round($mins)) : $vig;
        $week[] = ['date' => $d, 'minutes' => $mins === null ? null : (int) round($mins), 'vigorous' => $vig];
    }
    $weeks150 = [];
    for ($k = 11; $k >= 0; $k--) {
        $w0 = date('Y-m-d', strtotime("$ws 12:00 -" . ($k * 7) . ' days'));
        $tot = 0; $has = false;
        for ($i = 0; $i < 7; $i++) { $d = date('Y-m-d', strtotime("$w0 12:00 +$i days")); if (isset($ah[$d]['exercise_min'])) { $tot += $ah[$d]['exercise_min']; $has = true; } }
        $weeks150[] = ['week' => $w0, 'minutes' => $has ? (int) round($tot) : null];
    }

    // Cardio fitness: VO2 max (Apple Watch, or entered by hand), cardio minutes a week, heart rate recovery.
    $vo2 = [];
    foreach ($ah as $d => $r) if ($r['vo2max'] !== null && $d >= $from84) $vo2[$d] = $r['vo2max'];
    foreach (q_all("SELECT date, value FROM measurements WHERE user_id = ? AND kind = 'vo2max' AND date >= ?", [$uid, $from84]) as $r) $vo2[$r['date']] ??= (float) $r['value'];
    ksort($vo2);
    $cardioWeeks = [];
    $cs = cardio_sessions($uid, $from84, $today);
    for ($k = 11; $k >= 0; $k--) {
        $w0 = date('Y-m-d', strtotime("$ws 12:00 -" . ($k * 7) . ' days')); $w1 = date('Y-m-d', strtotime("$w0 12:00 +6 days"));
        $cardioWeeks[] = ['week' => $w0, 'minutes' => (int) round(array_sum(array_map(fn($c) => $c['date'] >= $w0 && $c['date'] <= $w1 ? ($c['duration_s'] ?? 0) : 0, $cs)) / 60)];
    }
    $hrrList = [];
    foreach ($ah as $d => $r) if ($r['hrr'] !== null && $d >= $from84) $hrrList[] = ['date' => $d, 'bpm' => $r['hrr']];

    return [
        'profile' => $prof,
        'step_floor' => step_floor($s),
        'fueling' => [
            'lift' => $avgOf($liftLogged), 'rest' => $avgOf($restLogged),
            'meals' => $byMeal,
            'post_protein' => ['sessions' => count($post), 'had' => count(array_filter($post, fn($p) => $p['had'])), 'list' => array_column($post, 'had')],
            'carbs_before' => ['low' => $b($buckets['low']), 'mid' => $b($buckets['mid']), 'high' => $b($buckets['high'])],
            'caffeine' => ['yes' => $b($caffYes), 'no' => $b($caffNo)],
        ],
        'drinking' => ['heavy' => $sum($after['heavy']), 'light' => $sum($after['light'])],
        'rhr' => ['days' => $rhr30, 'normal' => $normal, 'now' => $rhrNow, 'elevated' => $elevated],
        'stalled' => $stalled,
        'relative' => ['lifts' => $rel, 'trend_kg' => $trendKg === null ? null : round($trendKg, 1), 'change_kg' => $trendKg !== null && $kg6 !== null ? round($trendKg - $kg6, 1) : null],
        'active' => ['week' => $week, 'weeks' => $weeks150],
        'fitness' => ['vo2' => array_map(fn($d, $v) => ['date' => $d, 'value' => $v], array_keys($vo2), array_values($vo2)), 'cardio_weeks' => $cardioWeeks, 'hrr' => $hrrList],
    ];
}

/**
 * GET food/processing: the share of calories from ultra-processed food over the last 7 finished days,
 * by day, against the 4 weeks before, with the foods that contribute most. Entries with an unknown
 * processing level are left out of the share; coverage says how much of what you ate is known.
 */
function route_food_processing(int $uid, string $m) {
    $today = today();
    $from7 = date('Y-m-d', strtotime("$today -7 days"));
    $from35 = date('Y-m-d', strtotime("$today -35 days"));
    $rows = q_all('SELECT e.date, e.name, e.kcal, e.upf FROM diary_entries e LEFT JOIN days d ON d.user_id = e.user_id AND d.date = e.date
        WHERE e.user_id = ? AND e.date BETWEEN ? AND ? AND e.date < ? AND COALESCE(d.status, \'auto\') <> \'exclude\'', [$uid, $from35, $today, $today]);
    $agg = function ($rs) {
        $known = 0; $up = 0; $all = 0;
        foreach ($rs as $r) { $k = (float) $r['kcal']; $all += $k; if ($r['upf'] !== null) { $known += $k; $up += $k * (float) $r['upf']; } }
        return ['share' => $known > 0 ? round($up / $known * 100) : null, 'coverage' => $all > 0 ? round($known / $all * 100) : null, 'kcal' => round($up)];
    };
    $recent = array_filter($rows, fn($r) => $r['date'] >= $from7);
    $before = array_filter($rows, fn($r) => $r['date'] < $from7);
    $days = [];
    for ($d = $from7; $d < $today; $d = date('Y-m-d', strtotime("$d 12:00 +1 day"))) $days[] = ['date' => $d] + $agg(array_filter($recent, fn($r) => $r['date'] === $d));
    $top = [];
    foreach ($recent as $r) if ($r['upf'] !== null && (float) $r['upf'] > 0) {
        $k = mb_strtolower($r['name']);
        $top[$k] ??= ['name' => $r['name'], 'kcal' => 0, 'times' => 0, 'days' => []];
        $top[$k]['kcal'] += (float) $r['kcal'] * (float) $r['upf']; $top[$k]['times']++; $top[$k]['days'][$r['date']] = true;
    }
    usort($top, fn($a, $b) => $b['kcal'] <=> $a['kcal']);
    $top = array_map(fn($t) => ['name' => $t['name'], 'kcal' => round($t['kcal']), 'times' => $t['times'], 'weekend' => count(array_filter(array_keys($t['days']), fn($d) => (int) date('N', strtotime($d)) >= 6)) > 0], array_slice($top, 0, 5));
    $wk = array_filter($recent, fn($r) => (int) date('N', strtotime($r['date'])) <= 5);
    $we = array_filter($recent, fn($r) => (int) date('N', strtotime($r['date'])) >= 6);
    return ['week' => $agg($recent), 'before' => $agg($before), 'days' => $days, 'top' => $top, 'weekday' => $agg($wk)['share'], 'weekend' => $agg($we)['share']];
}
