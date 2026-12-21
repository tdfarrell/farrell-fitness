<?php
// Records for every kind of exercise and activity: lifts (best estimated max), bodyweight reps, weighted
// and assisted bodyweight, bands, holds, carries and sleds, machines, jumps, rounds and cardio distances.

/** Which records filter a record belongs to. */
const RECORD_FILTERS = ['Lifts', 'Bodyweight', 'Bands', 'Holds', 'Carries and sleds', 'Machines', 'Jumps', 'Rounds', 'Circuits', 'Distance'];

function route_training_records(int $uid, string $m) {
    $all = records_all($uid, (bool) param('series'));
    return ['records' => $all['records'], 'filters' => RECORD_FILTERS];
}

/** Records where a lower number is better: least assistance, fastest sled, best split, best pace. */
function record_lower(array $r): bool {
    return in_array($r['tag'], ['Assisted', 'Sled'], true) || in_array($r['value']['kind'], ['split500', 'pace'], true) || ($r['series_kind'] ?? '') === 'pace';
}

/** A record value as one number for a chart: bands become their weight. */
function record_num(array $v, array $bands): ?float {
    if ($v['kind'] === 'band') return band_kg($bands, $v['v']);
    return is_numeric($v['v']) ? (float) $v['v'] : null;
}

/** Keeps the best point for each date. */
function record_best_per_date(array $pts, bool $lower): array {
    $by = [];
    foreach ($pts as $p) {
        if ($p[1] === null) continue;
        $k = $p[0] . '|' . ($p[2] ?? '');
        if (!isset($by[$k]) || ($lower ? $p[1] < $by[$k][1] : $p[1] > $by[$k][1])) $by[$k] = $p;
    }
    $out = array_values($by);
    usort($out, fn($a, $b) => strcmp($a[0], $b[0]));
    return $out;
}

/**
 * Every record, each with a stable key. With $series, each also gets `points`: [[date, number, setting]] of the same
 * measure for every session (all time), and `lower` (true where smaller is better). $ctx (by reference) gets the
 * raw sets by exercise and cardio sessions by record key, for the detail route.
 */
function records_all(int $uid, bool $series = false, ?array &$ctx = null): array {
    $s = get_settings($uid);
    $sets = q_all('SELECT w.date, w.id wid, s.*, e.name, e.category, e.measures, e.load_type, e.rep_lo, e.measure AS legacy_measure, e.kind, e.equipment, e.per_side
        FROM workout_sets s JOIN workouts w ON w.id = s.workout_id JOIN exercises e ON e.id = s.exercise_id
        WHERE w.user_id = ? AND s.warmup = 0 ORDER BY w.date, w.id, s.position', [$uid]);
    $by = [];
    foreach ($sets as $r) $by[(int) $r['exercise_id']][] = $r;
    $weights = [];
    foreach (q_all('SELECT date, weight_kg FROM weights WHERE user_id = ? ORDER BY date', [$uid]) as $w) $weights[$w['date']] = (float) $w['weight_kg'];
    $out = [];
    foreach ($by as $id => $list) {
        $e = $list[0];
        $model = empty($e['category']) ? exercise_model_from_legacy(['name' => $e['name'], 'equipment' => $e['equipment'], 'kind' => $e['kind'], 'measure' => $e['legacy_measure'], 'per_side' => $e['per_side']]) : null;
        $cat = $model['category'] ?? $e['category'];
        $meas = $model['measures'] ?? (json_decode($e['measures'] ?? '[]', true) ?: ['reps']);
        $load = $model['load_type'] ?? ($e['load_type'] ?: 'external');
        $straight = array_values(array_filter($list, fn($r) => empty($r['round_no'])));
        $repLo = $e['rep_lo'] === null ? null : (int) $e['rep_lo'];
        if ($straight) {
            $recs = exercise_records($id, $e['name'], $cat, $meas, $load, $straight, $s['bands'], $weights, $repLo);
            $sessions = [];
            if ($series) foreach ($straight as $r) $sessions[$r['wid']][] = $r;
            foreach ($recs as $i => $rec) {
                $rec['key'] = "ex:$id:$i";
                $rec['load'] = $load;
                if ($series) {
                    $lower = record_lower($rec);
                    $pts = [];
                    foreach ($sessions as $list2) {
                        foreach (exercise_records($id, $e['name'], $cat, $meas, $load, $list2, $s['bands'], $weights, $repLo) as $r2) {
                            if ($r2['tag'] === $rec['tag'] && $r2['value']['kind'] === $rec['value']['kind'] && strtok($r2['what'], ',') === strtok($rec['what'], ',')) { $pts[] = [$list2[0]['date'], record_num($r2['value'], $s['bands']), null]; break; }
                        }
                    }
                    $rec['lower'] = $lower;
                    $rec['points'] = record_best_per_date($pts, $lower);
                }
                $out[] = $rec;
            }
        }
        if ($ctx !== null || func_num_args() > 2) $ctx['sets'][$id] = $straight;
        // Circuit rounds: the most reps in one round, at the heaviest weight that has the most.
        $best = null;
        foreach ($list as $r) {
            if (empty($r['round_no']) || !$r['reps']) continue;
            $sc = (float) $r['weight_kg'] * 1000 + (int) $r['reps'];
            if (!$best || $sc > $best[0]) $best = [$sc, $r];
        }
        if ($best) {
            $r = $best[1];
            $rec = ['exercise_id' => $id, 'key' => "cr:$id", 'filter' => 'Circuits', 'tag' => 'Circuit', 'name' => $e['name'], 'what' => 'Most reps in a circuit round',
                'value' => ['kind' => 'reps', 'v' => (int) $r['reps'], 'kg' => $r['weight_kg'] === null ? null : (float) $r['weight_kg'], 'equipment' => $r['equipment'] ?: null], 'date' => $r['date']];
            if ($series) {
                $rec['lower'] = false;
                $rec['points'] = record_best_per_date(array_map(fn($x) => [$x['date'], (float) $x['reps'], null], array_filter($list, fn($x) => !empty($x['round_no']) && $x['reps'])), false);
            }
            $out[] = $rec;
        }
    }
    // Cardio: fastest and longest, and the most rounds for boxing-style sessions.
    $cs = cardio_sessions($uid, '2000-01-01', today());
    $acts = [];
    foreach ($cs as $c) {
        $k = $c['record_key'] ?? $c['activity'];
        if ($series || func_num_args() > 2) $ctx['cardio'][$k][] = $c;
        $a = &$acts[$k];
        $a ??= ['pace' => null, 'long' => null, 'rounds' => null, 'activity' => $c['activity']];
        if (($c['distance_m'] ?? 0) >= 1000 && $c['duration_s']) {
            $p = $c['duration_s'] / ($c['distance_m'] / 1000);
            if (!$a['pace'] || $p < $a['pace']['p']) $a['pace'] = ['p' => $p, 'c' => $c];
        }
        if ($c['distance_m'] && (!$a['long'] || $c['distance_m'] > $a['long']['distance_m'])) $a['long'] = $c;
        $rn = $c['detail']['rounds'] ?? null;
        if ($rn && (!$a['rounds'] || $rn > $a['rounds']['detail']['rounds'])) $a['rounds'] = $c;
        unset($a);
    }
    foreach ($acts as $k => $a) {
        $sess = $ctx['cardio'][$k] ?? [];
        $add = function (array $rec, string $what) use (&$out, $series, $sess, $k) {
            $rec['key'] = "c:$what:$k";
            $rec['activity'] = $rec['activity'] ?? null;
            if ($series) {
                $pts = cardio_record_points($sess, $what);
                $rec['series_kind'] = $what === 'pace' ? 'pace' : ($what === 'long' ? 'distance' : 'count');
                $rec['lower'] = $what === 'pace';
                $rec['points'] = record_best_per_date($pts, $rec['lower']);
            }
            $out[] = $rec;
        };
        if ($a['pace']) {
            $c = $a['pace']['c'];
            // A 5 km (or longer) run gets its 5 km time; otherwise the best pace.
            $five = abs($c['distance_m'] - 5000) < 150;
            $add(['filter' => 'Distance', 'tag' => 'Pace', 'name' => $five ? "5 km {$c['activity']}" : $k, 'what' => $five ? 'Fastest' . ($c['setting'] ? ', ' . $c['setting'] : '') : 'Best pace',
                'value' => $five ? ['kind' => 'time', 'v' => $c['duration_s']] : ['kind' => 'pace', 'v' => round($a['pace']['p'], 1), 'activity' => $c['activity']], 'date' => $c['date'], 'activity' => $c['activity']], 'pace');
        }
        if ($a['long']) $add(['filter' => 'Distance', 'tag' => 'Distance', 'name' => $k, 'what' => 'Longest', 'value' => ['kind' => 'distance', 'v' => $a['long']['distance_m']], 'date' => $a['long']['date'], 'activity' => $a['activity']], 'long');
        if ($a['rounds']) {
            $d = $a['rounds']['detail'];
            $add(['filter' => 'Rounds', 'tag' => 'Rounds', 'name' => $a['activity'] . (!empty($d['style']) ? ', ' . strtolower($d['style']) : ''),
                'what' => 'Most ' . (!empty($d['round_s']) ? fmt_mmss($d['round_s']) . ' ' : '') . 'rounds', 'value' => ['kind' => 'count', 'v' => $d['rounds']], 'date' => $a['rounds']['date'], 'activity' => $a['activity']], 'rounds');
        }
    }
    usort($out, fn($a, $b) => strcmp($b['date'], $a['date']));
    return ['records' => $out];
}

/** Per-session numbers for a cardio record: pace (seconds per km, 1 km or more), distance (m) or rounds. */
function cardio_record_points(array $sess, string $what): array {
    $pts = [];
    foreach ($sess as $c) {
        if ($what === 'pace' && ($c['distance_m'] ?? 0) >= 1000 && $c['duration_s']) $pts[] = [$c['date'], round($c['duration_s'] / ($c['distance_m'] / 1000), 1), $c['setting'] ?? null];
        elseif ($what === 'long' && $c['distance_m']) $pts[] = [$c['date'], (float) $c['distance_m'], $c['setting'] ?? null];
        elseif ($what === 'rounds' && !empty($c['detail']['rounds'])) $pts[] = [$c['date'], (float) $c['detail']['rounds'], null];
    }
    return $pts;
}

/**
 * One record in detail: its main measure and the others worth charting for it, each as points over all time.
 * measures: [{id, label, kind, lower, agg (session|week_best|week_sum), points}]. recent: the last few sessions.
 */
function route_training_record(int $uid, string $m) {
    $key = (string) param('key', '');
    $ctx = ['sets' => [], 'cardio' => []];
    $all = records_all($uid, true, $ctx);
    $rec = null;
    foreach ($all['records'] as $r) if ($r['key'] === $key) $rec = $r;
    if (!$rec) fail(404, 'That record isn’t there any more');
    $main = ['id' => 'main', 'label' => $rec['what'], 'kind' => $rec['series_kind'] ?? $rec['value']['kind'], 'lower' => $rec['lower'], 'agg' => 'session', 'points' => $rec['points']];
    $measures = [$main];
    $recent = [];
    if (str_starts_with($key, 'c:')) {
        [, $what, $k] = explode(':', $key, 3);
        $sess = $ctx['cardio'][$k] ?? [];
        $pace = ['id' => 'pace', 'label' => 'Pace', 'kind' => 'pace', 'lower' => true, 'agg' => 'week_best', 'points' => record_best_per_date(cardio_record_points($sess, 'pace'), true)];
        $dist = ['id' => 'distance', 'label' => 'Distance', 'kind' => 'distance', 'lower' => false, 'agg' => 'session', 'points' => record_best_per_date(cardio_record_points($sess, 'long'), false)];
        $week = ['id' => 'weekly', 'label' => 'Per week', 'kind' => 'distance', 'lower' => false, 'agg' => 'week_sum', 'points' => array_map(fn($c) => [$c['date'], (float) $c['distance_m'], $c['setting'] ?? null], array_filter($sess, fn($c) => $c['distance_m']))];
        if ($what === 'pace') $measures = [['label' => 'Pace', 'agg' => 'week_best'] + $main, $dist, $week];
        elseif ($what === 'long') $measures = [['label' => 'Distance'] + $main, $pace, $week];
        else {
            $time = ['id' => 'time', 'label' => 'Total time', 'kind' => 'minutes', 'lower' => false, 'agg' => 'session', 'points' => array_values(array_map(fn($c) => [$c['date'], round($c['duration_s'] / 60, 1), null], array_filter($sess, fn($c) => $c['duration_s'])))];
            $measures = [['label' => 'Rounds'] + $main, $time, ['id' => 'week_rounds', 'label' => 'Per week', 'agg' => 'week_sum', 'points' => $main['points']] + $main];
        }
        foreach (array_slice(array_reverse($sess), 0, 5) as $c) $recent[] = ['date' => $c['date'], 'distance_m' => $c['distance_m'], 'duration_s' => $c['duration_s'], 'setting' => $c['setting'] ?? null,
            'rounds' => $c['detail']['rounds'] ?? null, 'whoop' => !empty($c['whoop_id']), 'activity' => $c['activity'], 'id' => $c['id'] ?? null];
    } elseif (isset($rec['exercise_id']) && str_starts_with($key, 'ex:')) {
        $by = [];
        foreach ($ctx['sets'][$rec['exercise_id']] ?? [] as $r) $by[$r['wid']][] = $r;
        $heavy = []; $reps = []; $vol = []; $tot = [];
        foreach ($by as $list) {
            $d = $list[0]['date'];
            $w = array_filter(array_map(fn($r) => $r['weight_kg'] === null ? null : (float) $r['weight_kg'], $list), fn($x) => $x !== null);
            if ($w) $heavy[] = [$d, max($w), null];
            $rp = array_filter(array_map(fn($r) => $r['reps'] === null ? null : (int) $r['reps'], $list), fn($x) => $x !== null);
            if ($rp) { $reps[] = [$d, (float) max($rp), null]; $tot[] = [$d, (float) array_sum($rp), null]; }
            $v = array_sum(array_map(fn($r) => (float) $r['weight_kg'] * (int) $r['reps'], $list));
            if ($v > 0) $vol[] = [$d, round($v, 1), null];
        }
        if ($rec['tag'] === 'Lift') {
            $measures = [['label' => 'Est. max'] + $main,
                ['id' => 'heaviest', 'label' => 'Heaviest', 'kind' => 'kg', 'lower' => false, 'agg' => 'session', 'points' => record_best_per_date($heavy, false)],
                ['id' => 'reps', 'label' => 'Best reps', 'kind' => 'reps', 'lower' => false, 'agg' => 'session', 'points' => record_best_per_date($reps, false)],
                ['id' => 'volume', 'label' => 'Volume', 'kind' => 'kg', 'lower' => false, 'agg' => 'session', 'points' => record_best_per_date($vol, false)]];
        } elseif ($rec['value']['kind'] === 'reps' && $tot) {
            $measures = [['label' => 'Best set'] + $main, ['id' => 'total', 'label' => 'Total reps', 'kind' => 'reps', 'lower' => false, 'agg' => 'session', 'points' => record_best_per_date($tot, false)]];
            if ($rec['tag'] === 'Bodyweight +' && $heavy) $measures[] = ['id' => 'added', 'label' => 'Added weight', 'kind' => 'kg', 'lower' => false, 'agg' => 'session', 'points' => record_best_per_date($heavy, false)];
        }
    }
    return ['record' => $rec, 'measures' => $measures, 'recent' => $recent];
}

function fmt_mmss(int $s): string { return intdiv($s, 60) . '-minute'; }

/** The records that make sense for one exercise, from its working sets. */
function exercise_records(int $id, string $name, string $cat, array $meas, string $load, array $sets, array $bands, array $weights, ?int $repLo): array {
    $out = [];
    $rec = fn($filter, $tag, $what, $value, $date) => ['exercise_id' => $id, 'filter' => $filter, 'tag' => $tag, 'name' => $name, 'what' => $what, 'value' => $value, 'date' => $date];
    $num = fn($r, $k) => $r[$k] === null ? null : (float) $r[$k];
    $best = function (callable $score) use ($sets) { $b = null; $bs = null; foreach ($sets as $r) { $v = $score($r); if ($v !== null && ($bs === null || $v > $bs)) { $bs = $v; $b = $r; } } return $b; };
    $has = fn($m) => in_array($m, $meas, true);

    if ($has('rounds')) {
        $r = $best(fn($r) => $num($r, 'rounds'));
        if ($r) $out[] = $rec('Rounds', 'Rounds', 'Most rounds', ['kind' => 'count', 'v' => (int) $r['rounds']], $r['date']);
        return $out;
    }
    if ($has('height')) {
        $r = $best(fn($r) => $num($r, 'height_cm'));
        if ($r) $out[] = $rec('Jumps', 'Jump', 'Highest', ['kind' => 'height', 'v' => (float) $r['height_cm']], $r['date']);
        return $out;
    }
    if ($cat === 'Plyometric' && $has('distance')) {
        $r = $best(fn($r) => $num($r, 'distance_m'));
        if ($r) $out[] = $rec('Jumps', 'Jump', 'Farthest', ['kind' => 'distance_m', 'v' => (float) $r['distance_m']], $r['date']);
        return $out;
    }
    if ($has('calories')) {
        $r = $best(fn($r) => $r['kcal'] && $r['duration_s'] ? $r['kcal'] / ($r['duration_s'] / 60) : null);
        if ($r) $out[] = $rec('Machines', 'Machine', 'Most calories a minute', ['kind' => 'calmin', 'v' => round($r['kcal'] / ($r['duration_s'] / 60), 1)], $r['date']);
        elseif ($r = $best(fn($r) => $num($r, 'kcal'))) $out[] = $rec('Machines', 'Machine', 'Most calories in a set', ['kind' => 'kcal', 'v' => (float) $r['kcal']], $r['date']);
        return $out;
    }
    if ($has('distance') && $has('time')) {
        if ($cat === 'Carry' || $cat === 'Conditioning' || $load === 'external') {
            // The distance you do most, at the heaviest load: the fastest time.
            $dists = array_count_values(array_map(fn($r) => (string) round((float) $r['distance_m']), array_filter($sets, fn($r) => $r['distance_m'])));
            if ($dists) {
                arsort($dists); $d = (float) array_key_first($dists);
                $at = array_filter($sets, fn($r) => abs((float) $r['distance_m'] - $d) < 0.6 && $r['duration_s']);
                $maxKg = max(array_map(fn($r) => (float) $r['weight_kg'], $at ?: [['weight_kg' => 0]]));
                $atKg = array_filter($at, fn($r) => abs((float) $r['weight_kg'] - $maxKg) < 0.01);
                if ($cat === 'Carry' && $atKg) {
                    $r = array_values($atKg)[0];
                    $out[] = $rec('Carries and sleds', 'Carry', 'Heaviest for ' . round($d) . ' m', ['kind' => 'kg', 'v' => $maxKg, 'per_hand' => $cat === 'Carry'], $r['date']);
                } elseif ($atKg) {
                    usort($atKg, fn($a, $b) => $a['duration_s'] <=> $b['duration_s']);
                    $r = $atKg[0];
                    $out[] = $rec('Carries and sleds', 'Sled', 'Fastest ' . round($d) . ' m' . ($maxKg ? ', heaviest load' : ''), ['kind' => 'time', 'v' => (int) $r['duration_s'], 'kg' => $maxKg, 'm' => $d], $r['date']);
                }
            }
        } else {
            $r = $best(fn($r) => $r['distance_m'] && $r['duration_s'] ? -$r['duration_s'] / ($r['distance_m'] / 500) : null);
            if ($r) $out[] = $rec('Machines', 'Machine', 'Best 500 m split', ['kind' => 'split500', 'v' => round($r['duration_s'] / ($r['distance_m'] / 500), 1)], $r['date']);
        }
        return $out;
    }
    if ($has('time') && !$has('reps')) {
        $r = $best(fn($r) => $num($r, 'duration_s'));
        if ($r) $out[] = $rec($cat === 'Carry' ? 'Carries and sleds' : 'Holds', $cat === 'Carry' ? 'Carry' : 'Hold', 'Longest', ['kind' => 'time', 'v' => (int) $r['duration_s']], $r['date']);
        $heavy = $best(fn($r) => $r['weight_kg'] && $r['duration_s'] ? (float) $r['weight_kg'] * 10000 + $r['duration_s'] : null);
        if ($heavy && $cat === 'Carry') $out[] = $rec('Carries and sleds', 'Carry', 'Heaviest', ['kind' => 'kg', 'v' => (float) $heavy['weight_kg']], $heavy['date']);
        return $out;
    }
    // Reps-based.
    switch ($load) {
        case 'band':
            $r = $best(fn($r) => ($kg = band_kg($bands, $r['band'])) === null ? null : $kg * 1000 + (int) $r['reps']);
            if ($r) $out[] = $rec('Bands', 'Band', 'Heaviest band, ' . (int) $r['reps'] . ' reps', ['kind' => 'band', 'v' => $r['band']], $r['date']);
            break;
        case 'assisted':
            $need = $repLo ?: 1;
            $r = $best(fn($r) => (int) $r['reps'] >= $need ? -((float) $r['weight_kg']) * 1000 + (int) $r['reps'] : null);
            if ($r) $out[] = $rec('Bodyweight', 'Assisted', 'Least assistance for ' . ($repLo ? "$repLo reps" : (int) $r['reps'] . ' reps'), ['kind' => 'kg', 'v' => (float) $r['weight_kg']], $r['date']);
            break;
        case 'bw_plus':
            $r = $best(fn($r) => $r['reps'] ? (float) $r['weight_kg'] * 1000 + (int) $r['reps'] : null);
            if ($r && $r['weight_kg']) $out[] = $rec('Bodyweight', 'Bodyweight +', 'Most reps at the heaviest added weight', ['kind' => 'reps', 'v' => (int) $r['reps'], 'added_kg' => (float) $r['weight_kg']], $r['date']);
            $bw = $best(fn($r) => !$r['weight_kg'] && $r['reps'] ? (int) $r['reps'] : null);
            if ($bw) $out[] = $rec('Bodyweight', 'Bodyweight', 'Most in one set', ['kind' => 'reps', 'v' => (int) $bw['reps']], $bw['date']);
            break;
        case 'bodyweight': case 'none':
            $r = $best(fn($r) => $r['reps'] ? (int) $r['reps'] : null);
            if ($r) $out[] = $rec($cat === 'Plyometric' ? 'Jumps' : 'Bodyweight', $cat === 'Plyometric' ? 'Jump' : 'Bodyweight', 'Most in one set', ['kind' => 'reps', 'v' => (int) $r['reps']], $r['date']);
            break;
        case 'machine':
            $r = $best(fn($r) => $r['level'] !== null ? (float) $r['level'] * 1000 + (int) $r['reps'] : ($r['weight_kg'] !== null ? (float) $r['weight_kg'] * 1000 + (int) $r['reps'] : null));
            if ($r && $r['level'] !== null) $out[] = $rec('Machines', 'Machine', 'Highest level, ' . (int) $r['reps'] . ' reps', ['kind' => 'level', 'v' => (float) $r['level']], $r['date']);
            elseif ($r) $out[] = $rec('Machines', 'Machine', 'Heaviest, ' . (int) $r['reps'] . ' reps', ['kind' => 'kg', 'v' => (float) $r['weight_kg']], $r['date']);
            break;
        default:
            $r = $best(fn($r) => e1rm_kg($r['weight_kg'] === null ? null : (float) $r['weight_kg'], $r['reps'] === null ? null : (int) $r['reps']));
            if ($r) {
                $e = e1rm_kg((float) $r['weight_kg'], (int) $r['reps']);
                $kg = weight_near($weights, $r['date']);
                $out[] = $rec($cat === 'Carry' ? 'Carries and sleds' : 'Lifts', $cat === 'Carry' ? 'Carry' : 'Lift', 'Best estimated max', ['kind' => 'kg', 'v' => round($e, 1), 'ratio' => $kg ? round($e / $kg, 2) : null], $r['date']);
            }
    }
    return $out;
}
