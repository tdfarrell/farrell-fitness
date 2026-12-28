<?php
// Circuits: a timed block that records each move's reps (or time, calories, metres) in every round,
// with one weight and the equipment. Each round of each move is saved as a normal set (round_no set,
// block = the block's letter), so the move's own history, volume and muscles include it; this file
// puts the rounds back together per circuit, across sessions, by the circuit's stable id (cid).
declare(strict_types=1);

/** A set's value in its move's unit: reps, seconds, calories or metres. */
function circuit_value(array $s, string $unit): ?float {
    $v = match ($unit) { 's' => $s['duration_s'], 'cal' => $s['kcal'], 'm' => $s['distance_m'], default => $s['reps'] };
    return $v === null ? null : (float) $v;
}

/** Every session of one circuit, newest first: settings, moves, the rounds grid and totals. */
function circuit_sessions(int $uid, string $cid, int $limit = 60): array {
    if (!preg_match('/^[A-Za-z0-9-]{4,40}$/', $cid)) return [];
    $ws = q_all('SELECT id, date, name, blocks FROM workouts WHERE user_id = ? AND blocks LIKE ? ORDER BY date DESC, id DESC LIMIT ' . $limit,
        [$uid, '%"cid":"' . $cid . '"%']);
    $out = [];
    foreach ($ws as $w) {
        $b = null;
        foreach (json_decode((string) $w['blocks'], true) ?: [] as $x) if (($x['cid'] ?? null) === $cid) { $b = $x; break; }
        if (!$b || empty($b['track'])) continue;
        $items = $b['items'] ?? [];
        $col = [];
        foreach ($items as $i => $it) $col[(int) $it['exercise_id']] ??= $i;
        $grid = [];
        $sets = q_all('SELECT * FROM workout_sets WHERE workout_id = ? AND block = ? AND round_no IS NOT NULL ORDER BY round_no, position', [(int) $w['id'], $b['label']]);
        foreach ($sets as $s) {
            $i = $col[(int) $s['exercise_id']] ?? null;
            if ($i === null) continue;
            $r = (int) $s['round_no'] - 1;
            $grid[$r] ??= array_fill(0, count($items), null);
            $grid[$r][$i] = circuit_value($s, $items[$i]['unit'] ?? 'reps');
        }
        if ($grid) { ksort($grid); $n = max(array_keys($grid)) + 1; $grid = array_map(fn($r) => $grid[$r] ?? array_fill(0, count($items), null), range(0, $n - 1)); }
        $totals = $b['track'] === 'total' ? array_map(fn($v) => $v === null ? null : (int) $v, $b['round_totals'] ?? [])
            : array_map(fn($row) => array_sum(array_map(fn($v) => (float) $v, array_filter($row, fn($v) => $v !== null))), $grid);
        $load = $b['load_kg'] ?? null;
        if (!$load && $sets) foreach ($sets as $s) if ($s['weight_kg'] !== null) { $load = (float) $s['weight_kg']; break; }
        $equip = $b['equipment'] ?? null;
        if (!$equip && $sets) $equip = $sets[0]['equipment'] ?: null;
        $out[] = ['workout_id' => (int) $w['id'], 'date' => $w['date'], 'workout' => $w['name'], 'label' => $b['label'], 'name' => $b['name'] ?? null,
            'format' => $b['format'] ?? null, 'rounds' => $b['rounds'] ?? null, 'work_s' => $b['work_s'] ?? null, 'rest_s' => $b['rest_s'] ?? null, 'move_rest_s' => $b['move_rest_s'] ?? null,
            'minutes' => $b['minutes'] ?? null, 'cap_s' => $b['cap_s'] ?? null, 'track' => $b['track'], 'equipment' => $equip,
            'load_kg' => $load === null ? null : (float) $load, 'items' => $items, 'grid' => $grid, 'round_totals' => $totals,
            'total' => array_sum(array_map(fn($v) => (float) $v, array_filter($totals, fn($v) => $v !== null)))];
    }
    return $out;
}

/** circuits/history?cid=…: one circuit's sessions, with the best total for each equipment and weight. */
function route_circuits_history(int $uid, string $m) {
    $cid = (string) param('cid', '');
    $sessions = circuit_sessions($uid, $cid, (int) min(200, max(1, (int) param('limit', 60))));
    $bests = [];
    foreach ($sessions as $s) {
        $k = ($s['equipment'] ?? '') . '|' . ($s['load_kg'] === null ? '' : round($s['load_kg'], 2)) . (($s['format'] ?? '') === 'stations' ? '|t' : '');
        $bests[$k] ??= ['equipment' => $s['equipment'], 'load_kg' => $s['load_kg'], 'format' => $s['format'], 'total' => -1, 'date' => null, 'workout_id' => null, 'sessions' => 0];
        $bests[$k]['sessions']++;
        if ($s['total'] > $bests[$k]['total']) { $bests[$k]['total'] = $s['total']; $bests[$k]['date'] = $s['date']; $bests[$k]['workout_id'] = $s['workout_id']; }
    }
    $bests = array_values($bests);
    usort($bests, fn($a, $b) => ($b['load_kg'] ?? 0) <=> ($a['load_kg'] ?? 0));
    return ['cid' => $cid, 'name' => $sessions[0]['name'] ?? null, 'sessions' => $sessions, 'bests' => $bests];
}
