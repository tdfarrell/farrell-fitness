<?php
// Training blocks: 4 to 8 weeks of planned progression with a lighter deload week built in.
// Each week adds weight (and optionally a set) to the working sets of the routines in the block;
// the deload week cuts sets by about 40%, weights by 10%, or both.

const BLOCK_DELOADS = ['last', 'every4', 'none'];
const BLOCK_STYLES = ['sets', 'weight', 'both'];

function block_out(array $r): array {
    return ['id' => (int) $r['id'], 'name' => $r['name'], 'start_date' => $r['start_date'], 'weeks' => (int) $r['weeks'],
        'deload' => $r['deload'], 'deload_style' => $r['deload_style'], 'add_pct' => (float) $r['add_pct'], 'add_sets' => (int) $r['add_sets'],
        'max_sets' => (int) $r['max_sets'], 'early' => (bool) $r['early'], 'routine_ids' => array_map('intval', json_decode($r['routine_ids'] ?? '[]', true) ?: []),
        'deload_from' => $r['deload_from'], 'ended_on' => $r['ended_on'],
        'end_date' => date('Y-m-d', strtotime($r['start_date'] . ' 12:00 +' . ((int) $r['weeks'] * 7 - 1) . ' days'))];
}

/** Whether week $wk (1-based) is a deload week under the block's rule. */
function block_is_deload_week(array $b, int $wk): bool {
    if ($b['deload'] === 'last') return $wk === $b['weeks'];
    if ($b['deload'] === 'every4') return $wk % 4 === 0;
    return false;
}

/** Where a date falls in a block: week number, phase and what changes against week 1. Null outside the block. */
function block_week(array $b, string $date): ?array {
    if ($date < $b['start_date'] || $date > $b['end_date'] || ($b['ended_on'] && $date >= $b['ended_on'])) return null;
    $wk = intdiv((int) round((strtotime("$date 12:00") - strtotime($b['start_date'] . ' 12:00')) / 86400), 7) + 1;
    $deload = block_is_deload_week($b, $wk) || ($b['deload_from'] && $date >= $b['deload_from']);
    // Progress counts the build weeks before this one, skipping deloads, so weights pick up where they left off.
    $built = 0;
    for ($i = 1; $i < $wk; $i++) if (!block_is_deload_week($b, $i)) $built++;
    $nextDeload = !$deload && block_is_deload_week($b, $wk + 1);
    $phase = $deload ? 'deload' : ($nextDeload && $b['deload'] === 'last' ? 'peak' : 'build');
    $pct = $deload ? (in_array($b['deload_style'], ['weight', 'both'], true) ? -10.0 : 0.0) : round($b['add_pct'] * $built, 2);
    return ['week' => $wk, 'weeks' => $b['weeks'], 'phase' => $phase, 'weight_pct' => $pct,
        'extra_sets' => $deload ? 0 : $b['add_sets'] * $built, 'max_sets' => $b['max_sets'],
        'set_factor' => $deload && in_array($b['deload_style'], ['sets', 'both'], true) ? 0.6 : 1.0,
        'week_start' => date('Y-m-d', strtotime($b['start_date'] . ' 12:00 +' . (($wk - 1) * 7) . ' days'))];
}

function blocks_for(int $uid): array {
    return array_map('block_out', q_all('SELECT * FROM training_blocks WHERE user_id = ? ORDER BY start_date DESC, id DESC', [$uid]));
}

function active_block(int $uid, ?string $date = null): ?array {
    $date ??= today();
    foreach (blocks_for($uid) as $b) if (($w = block_week($b, $date)) !== null) return $b + ['now' => $w];
    return null;
}

/** Suggests an early deload: load up 30%+ on the week before and WHOOP recovery under 50% for the last 4 days. */
function block_early_suggestion(int $uid, array $b): ?array {
    if (!$b['early'] || ($b['now']['phase'] ?? '') === 'deload') return null;
    $today = today();
    $ws = week_start($today);
    $from = date('Y-m-d', strtotime("$ws 12:00 -14 days"));
    $load = [];
    foreach (output_days($uid, $from, $today)['days'] as $d => $x) {
        $w = week_start($d);
        $load[$w] = ($load[$w] ?? 0) + array_sum(array_map(fn($a) => $a['srpe'], $x['activities']));
    }
    $prev = $load[date('Y-m-d', strtotime("$ws 12:00 -14 days"))] ?? 0;
    $last = $load[date('Y-m-d', strtotime("$ws 12:00 -7 days"))] ?? 0;
    $cur = $load[$ws] ?? 0;
    // Compare the most recent full week with the one before, or this week so far with last week.
    $jump = $prev > 0 ? round(($last / $prev - 1) * 100) : null;
    if ($last > 0 && $cur > $last) $jump = round(($cur / $last - 1) * 100);
    $rec = whoop_enabled() ? q_all('SELECT recovery FROM whoop_daily WHERE user_id = ? AND date > ? AND date <= ? AND recovery IS NOT NULL',
        [$uid, date('Y-m-d', strtotime("$today 12:00 -4 days")), $today]) : [];
    $avg = $rec ? array_sum(array_map(fn($r) => (float) $r['recovery'], $rec)) / count($rec) : null;
    if ($jump === null || $jump < 30 || $avg === null || $avg >= 50 || count($rec) < 3) return null;
    return ['load_change_pct' => (int) $jump, 'recovery_avg' => (int) round($avg), 'days' => count($rec)];
}

function route_blocks(int $uid, string $m) {
    $active = active_block($uid);
    if ($active) {
        $active['suggest_early'] = block_early_suggestion($uid, $active);
        $active['plan'] = [];
        for ($i = 1; $i <= $active['weeks']; $i++) {
            $d = date('Y-m-d', strtotime($active['start_date'] . ' 12:00 +' . (($i - 1) * 7) . ' days'));
            $active['plan'][] = block_week(array_merge($active, ['ended_on' => null, 'deload_from' => ($active['deload_from'] && $active['deload_from'] <= $d) ? $active['deload_from'] : null]), $d);
        }
    }
    return ['active' => $active, 'blocks' => blocks_for($uid)];
}

function route_blocks_save(int $uid, string $m) {
    $weeks = (int) req_num('weeks');
    if ($weeks < 2 || $weeks > 12) fail(400, 'A block runs 2 to 12 weeks');
    $deload = (string) param('deload', 'last');
    $style = (string) param('deload_style', 'both');
    $routines = array_values(array_unique(array_map('intval', (array) param('routine_ids', []))));
    $owned = $routines ? array_map(fn($r) => (int) $r['id'], q_all('SELECT id FROM routines WHERE user_id = ? AND id IN (' . implode(',', array_fill(0, count($routines), '?')) . ')', array_merge([$uid], $routines))) : [];
    $data = [
        'name' => mb_substr(trim((string) param('name', '')), 0, 120) ?: 'Training block',
        'start_date' => req_date('start_date'), 'weeks' => $weeks,
        'deload' => in_array($deload, BLOCK_DELOADS, true) ? $deload : 'last',
        'deload_style' => in_array($style, BLOCK_STYLES, true) ? $style : 'both',
        'add_pct' => max(0, min(10, (float) param('add_pct', 2.5))),
        'add_sets' => max(0, min(2, (int) param('add_sets', 0))),
        'max_sets' => max(1, min(10, (int) param('max_sets', 5))),
        'early' => param('early', true) ? 1 : 0,
        'routine_ids' => json_encode($owned),
    ];
    $id = (int) param('id', 0);
    if ($id && q_one('SELECT id FROM training_blocks WHERE id = ? AND user_id = ?', [$id, $uid])) db_update('training_blocks', $data, ['id' => $id]);
    else {
        // A new block ends any block still running.
        foreach (blocks_for($uid) as $b) if (!$b['ended_on'] && $b['end_date'] >= $data['start_date'] && $b['start_date'] < $data['start_date'])
            db_update('training_blocks', ['ended_on' => $data['start_date']], ['id' => $b['id']]);
        $id = db_insert('training_blocks', $data + ['user_id' => $uid, 'created_at' => time()]);
    }
    return route_blocks($uid, 'GET') + ['id' => $id];
}

function route_blocks_deload_now(int $uid, string $m) {
    $b = active_block($uid);
    if (!$b) fail(404, 'No block is running');
    db_update('training_blocks', ['deload_from' => week_start(today()) < $b['start_date'] ? $b['start_date'] : today()], ['id' => $b['id']]);
    return route_blocks($uid, 'GET');
}

function route_blocks_end(int $uid, string $m) {
    q('UPDATE training_blocks SET ended_on = ? WHERE id = ? AND user_id = ?', [today(), (int) req_num('id'), $uid]);
    return route_blocks($uid, 'GET');
}

function route_blocks_delete(int $uid, string $m) {
    q('DELETE FROM training_blocks WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    return route_blocks($uid, 'GET');
}
