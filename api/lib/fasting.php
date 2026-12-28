<?php
// Fasting: a timer you start and end (or that a daily schedule starts and ends), fasts added by hand for the past,
// notifications, and goals and challenges built on them. A fast's day is the day it ends (or now, while it runs).
// Fasting never changes calorie targets; the food log's "Fasted" day status is separate.

const FAST_PLANS = ['14:10' => 840, '16:8' => 960, '18:6' => 1080, '20:4' => 1200, 'omad' => 1380];
const FAST_MAX_MIN = 4320;      // 72 hours for a timed fast
const FAST_MANUAL_MAX_MIN = 10080; // 7 days for one added by hand
const FAST_FOOD_KCAL = 5;       // more than this in one go asks whether to end the fast

function fasting_defaults(): array {
    return ['plan' => '16:8', 'custom_min' => 960, 'show_today' => true, 'first_meal' => true, 'food_ends' => true,
        'schedule' => ['on' => false, 'start' => '20:00', 'end' => '12:00', 'days' => [0, 1, 2, 3, 4, 5, 6], 'confirm' => false],
        'notify' => ['goal' => true, 'close' => true, 'half' => false]];
}

function clean_fasting($f): array {
    $d = fasting_defaults();
    $f = is_array($f) ? $f : [];
    $out = $d;
    $out['plan'] = isset($f['plan']) && (isset(FAST_PLANS[$f['plan']]) || $f['plan'] === 'custom') ? $f['plan'] : $d['plan'];
    $out['custom_min'] = (int) max(60, min(FAST_MAX_MIN, (int) ($f['custom_min'] ?? $d['custom_min'])));
    foreach (['show_today', 'first_meal', 'food_ends'] as $k) $out[$k] = array_key_exists($k, $f) ? (bool) $f[$k] : $d[$k];
    $sc = is_array($f['schedule'] ?? null) ? $f['schedule'] : [];
    $hm = fn($v, $def) => is_string($v) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $v) ? $v : $def;
    $out['schedule'] = ['on' => (bool) ($sc['on'] ?? false), 'start' => $hm($sc['start'] ?? null, '20:00'), 'end' => $hm($sc['end'] ?? null, '12:00'),
        'days' => array_values(array_unique(array_filter(array_map('intval', (array) ($sc['days'] ?? $d['schedule']['days'])), fn($x) => $x >= 0 && $x <= 6))),
        'confirm' => (bool) ($sc['confirm'] ?? false)];
    sort($out['schedule']['days']);
    $no = is_array($f['notify'] ?? null) ? $f['notify'] : [];
    foreach (['goal', 'close', 'half'] as $k) $out['notify'][$k] = array_key_exists($k, $no) ? (bool) $no[$k] : $d['notify'][$k];
    return $out;
}

function fasting_settings(int $uid): array { return clean_fasting(get_settings($uid)['fasting'] ?? []); }

/** Minutes for a plan; 'custom' uses the saved custom length. */
function fast_plan_min(string $plan, array $f): int { return FAST_PLANS[$plan] ?? $f['custom_min']; }

/** The plan name for a length: a preset when it matches one, else custom. */
function fast_plan_for(int $min): string { $p = array_search($min, FAST_PLANS, true); return $p === false ? 'custom' : $p; }

/** Minutes between the schedule's start and end (the end is the next day when it isn't later the same day). */
function fast_sched_min(array $sc): int {
    [$sh, $sm] = array_map('intval', explode(':', $sc['start']));
    [$eh, $em] = array_map('intval', explode(':', $sc['end']));
    $m = ($eh * 60 + $em) - ($sh * 60 + $sm);
    return $m <= 0 ? $m + 1440 : $m;
}

/** Scheduled fasts whose start falls between two times: [[date, start_ts, end_ts]]. */
function fast_sched_between(array $sc, int $from, int $to): array {
    $out = [];
    $len = fast_sched_min($sc) * 60;
    for ($d = date('Y-m-d', $from - 86400); $d <= date('Y-m-d', $to); $d = date('Y-m-d', strtotime("$d 12:00 +1 day"))) {
        if (!in_array((int) date('w', strtotime("$d 12:00")), $sc['days'], true)) continue;
        $st = strtotime("$d {$sc['start']}");
        if ($st >= $from && $st <= $to) $out[] = [$d, $st, $st + $len];
    }
    return $out;
}

function fast_out(array $r, ?int $now = null): array {
    $now ??= time();
    $end = $r['end_at'] === null ? null : (int) $r['end_at'];
    $len = (int) round((($end ?? $now) - (int) $r['start_at']) / 60);
    $t = (int) $r['target_min'];
    return ['id' => (int) $r['id'], 'start_at' => (int) $r['start_at'], 'end_at' => $end, 'target_min' => $t, 'plan' => $r['plan'], 'source' => $r['source'],
        'note' => $r['note'], 'minutes' => $len, 'met' => $len >= $t, 'open' => $end === null, 'goal_at' => (int) $r['start_at'] + $t * 60,
        'date' => date('Y-m-d', $end ?? $now), 'start_date' => date('Y-m-d', (int) $r['start_at'])];
}

function fast_open(int $uid): ?array { return q_one('SELECT * FROM fasts WHERE user_id = ? AND end_at IS NULL ORDER BY start_at DESC LIMIT 1', [$uid]) ?: null; }

/**
 * Keeps scheduled fasts up to date: starts today's (or last night's) when it's due and nothing covers it yet,
 * and ends a scheduled fast at its goal. Cheap; called on reads, reminders and food logging.
 */
function fasting_tick(int $uid, ?int $now = null): void {
    $now ??= time();
    $f = fasting_settings($uid);
    $open = fast_open($uid);
    if ($open && $open['source'] === 'schedule' && $now >= (int) $open['start_at'] + (int) $open['target_min'] * 60) {
        db_update('fasts', ['end_at' => (int) $open['start_at'] + (int) $open['target_min'] * 60], ['id' => $open['id']]);
        $open = null;
    }
    $sc = $f['schedule'];
    if (!$sc['on'] || $sc['confirm'] || $open) return;
    foreach (fast_sched_between($sc, $now - 2 * 86400, $now) as [$d, $st, $en]) {
        if ($now >= $en) continue;
        if (q_one('SELECT id FROM fasts WHERE user_id = ? AND sched_key = ?', [$uid, $d])) continue;
        // Anything you logged or timed yourself since the scheduled start wins.
        if (q_one("SELECT id FROM fasts WHERE user_id = ? AND source != 'void' AND start_at < ? AND (end_at IS NULL OR end_at > ?)", [$uid, $now, $st])) continue;
        if (q_one('SELECT id FROM diary_entries WHERE user_id = ? AND created_at > ? AND kcal > ?', [$uid, $st, FAST_FOOD_KCAL])) continue;
        db_insert('fasts', ['user_id' => $uid, 'start_at' => $st, 'end_at' => null, 'target_min' => (int) (($en - $st) / 60), 'plan' => fast_plan_for((int) (($en - $st) / 60)),
            'source' => 'schedule', 'sched_key' => $d, 'note' => null, 'notified' => '', 'created_at' => $now]);
    }
}

/** The next scheduled fast after now: {start_at, end_at} or null. */
function fast_next_sched(array $f, int $now): ?array {
    if (!$f['schedule']['on']) return null;
    foreach (fast_sched_between($f['schedule'], $now, $now + 8 * 86400) as [, $st, $en]) return ['start_at' => $st, 'end_at' => $en];
    return null;
}

/** Days in a row, back from today, with a fast that met its goal. Days the schedule skips don't break the run. */
function fast_streak(int $uid, array $f, ?int $now = null): int {
    $now ??= time();
    $met = [];
    foreach (q_all("SELECT * FROM fasts WHERE user_id = ? AND source != 'void' AND end_at IS NOT NULL AND end_at >= ?", [$uid, $now - 400 * 86400]) as $r) { $o = fast_out($r, $now); if ($o['met']) $met[$o['date']] = true; }
    $open = fast_open($uid);
    if ($open && fast_out($open, $now)['met']) $met[date('Y-m-d', $now)] = true;
    $n = 0;
    $d = date('Y-m-d', $now);
    if (empty($met[$d])) $d = date('Y-m-d', strtotime("$d 12:00 -1 day")); // today isn't over yet
    for ($i = 0; $i < 400; $i++, $d = date('Y-m-d', strtotime("$d 12:00 -1 day"))) {
        if (!empty($met[$d])) { $n++; continue; }
        if ($f['schedule']['on'] && !in_array((int) date('w', strtotime("$d 12:00")), $f['schedule']['days'], true)) continue;
        break;
    }
    return $n;
}

/** What Today and the app shell need. */
function fasting_brief(int $uid): array {
    fasting_tick($uid);
    $f = fasting_settings($uid);
    $now = time();
    $open = fast_open($uid);
    $last = q_one("SELECT * FROM fasts WHERE user_id = ? AND source != 'void' AND end_at IS NOT NULL ORDER BY end_at DESC LIMIT 1", [$uid]);
    return ['current' => $open ? fast_out($open, $now) : null, 'last' => $last ? fast_out($last, $now) : null, 'next' => fast_next_sched($f, $now),
        'plan' => $f['plan'], 'plan_min' => fast_plan_min($f['plan'], $f), 'show_today' => $f['show_today'], 'used' => (bool) ($open || $last || $f['schedule']['on'])];
}

function route_fasting(int $uid, string $m) {
    fasting_tick($uid);
    $f = fasting_settings($uid);
    $now = time();
    $rows = q_all("SELECT * FROM fasts WHERE user_id = ? AND source != 'void' ORDER BY start_at DESC LIMIT 120", [$uid]);
    $all = array_map(fn($r) => fast_out($r, $now), $rows);
    // The last 7 days, today last: the longest fast ending each day (or running now).
    $days = [];
    for ($i = 6; $i >= 0; $i--) {
        $d = date('Y-m-d', strtotime(date('Y-m-d', $now) . " 12:00 -$i days"));
        $best = null;
        foreach ($all as $x) if ($x['date'] === $d && ($best === null || $x['minutes'] > $best['minutes'])) $best = $x;
        $days[] = ['date' => $d, 'minutes' => $best['minutes'] ?? 0, 'target_min' => $best['target_min'] ?? fast_plan_min($f['plan'], $f), 'met' => (bool) ($best['met'] ?? false), 'open' => (bool) ($best['open'] ?? false)];
    }
    $done = array_values(array_filter($all, fn($x) => !$x['open']));
    $recent = array_filter($done, fn($x) => $x['end_at'] >= $now - 30 * 86400);
    $open = array_values(array_filter($all, fn($x) => $x['open']))[0] ?? null;
    return ['current' => $open, 'history' => array_slice($done, 0, 60), 'days' => $days, 'next' => fast_next_sched($f, $now), 'settings' => $f, 'plans' => FAST_PLANS,
        'stats' => ['avg_min' => $recent ? (int) round(array_sum(array_column($recent, 'minutes')) / count($recent)) : null,
            'longest_min' => $recent ? max(array_column($recent, 'minutes')) : null, 'met_30' => count(array_filter($recent, fn($x) => $x['met'])), 'count_30' => count($recent),
            'streak' => fast_streak($uid, $f, $now)], 'now' => $now];
}

/** Hit fasting goals, and goals with a reward not yet celebrated: [{id, name, reward}]. Marks fasting goals hit when they are. */
function fasting_goal_news(int $uid): array {
    if (function_exists('goal_status')) foreach (q_all("SELECT * FROM goals WHERE user_id = ? AND kind = 'goal' AND status = 'active' AND metric LIKE 'fast_%'", [$uid]) as $g) goal_status($uid, goal_row_out($g));
    return array_map(fn($g) => ['id' => (int) $g['id'], 'name' => $g['name'], 'reward' => $g['reward'], 'finished_on' => $g['finished_on']],
        q_all("SELECT * FROM goals WHERE user_id = ? AND kind = 'goal' AND status = 'hit' AND celebrated = 0", [$uid]));
}

function fast_check_overlap(int $uid, int $start, ?int $end, int $exceptId = 0): void {
    $e = $end ?? PHP_INT_MAX;
    $hit = q_one("SELECT id FROM fasts WHERE user_id = ? AND id != ? AND source != 'void' AND start_at < ? AND (end_at IS NULL OR end_at > ?)", [$uid, $exceptId, $e, $start]);
    if ($hit) fail(400, 'That overlaps another fast');
}

function route_fasting_start(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    fasting_tick($uid);
    if (fast_open($uid)) fail(400, 'A fast is already running');
    $f = fasting_settings($uid);
    $now = time();
    $start = param('start_at') !== null ? (int) param('start_at') : $now;
    if ($start > $now + 60) fail(400, 'The start can’t be in the future');
    if ($start < $now - FAST_MAX_MIN * 60) fail(400, 'That start is more than 72 hours ago. Add it as a past fast instead');
    $plan = (string) param('plan', $f['plan']);
    if (!isset(FAST_PLANS[$plan]) && $plan !== 'custom') fail(400, 'Unknown plan');
    $target = $plan === 'custom' ? (int) param('target_min', $f['custom_min']) : FAST_PLANS[$plan];
    if ($target < 60 || $target > FAST_MAX_MIN) fail(400, 'A fast is 1 to 72 hours');
    fast_check_overlap($uid, $start, null);
    $id = db_insert('fasts', ['user_id' => $uid, 'start_at' => min($start, $now), 'end_at' => null, 'target_min' => $target, 'plan' => $plan, 'source' => 'timer',
        'sched_key' => param('sched_key') && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) param('sched_key')) ? (string) param('sched_key') : null, 'note' => null, 'notified' => '', 'created_at' => $now]);
    // Starting a plan makes it your usual one.
    $patch = ['plan' => $plan] + ($plan === 'custom' ? ['custom_min' => $target] : []);
    save_settings($uid, ['fasting' => array_replace_recursive(get_settings($uid)['fasting'] ?? [], $patch)]);
    return ['fast' => fast_out(q_one('SELECT * FROM fasts WHERE id = ?', [$id]))];
}

function route_fasting_end(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    fasting_tick($uid);
    $open = fast_open($uid);
    if (!$open) fail(400, 'No fast is running');
    $now = time();
    $end = param('end_at') !== null ? (int) param('end_at') : $now;
    if ($end > $now + 60 || $end <= (int) $open['start_at']) fail(400, 'The end must be after the start and not in the future');
    db_update('fasts', ['end_at' => min($end, $now)], ['id' => $open['id']]);
    return ['fast' => fast_out(q_one('SELECT * FROM fasts WHERE id = ?', [$open['id']])), 'goals_done' => fasting_goal_news($uid)];
}

/** Add a past fast, or change one (its start, end, goal or note). A running fast can have its start or goal changed. */
function route_fasting_save(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    $now = time();
    $id = (int) param('id', 0);
    $old = $id ? q_one('SELECT * FROM fasts WHERE id = ? AND user_id = ?', [$id, $uid]) : null;
    if ($id && !$old) fail(404, 'That fast isn’t there any more');
    $start = (int) param('start_at', $old['start_at'] ?? 0);
    $running = $old && $old['end_at'] === null && !param('end_at');
    $end = $running ? null : (int) param('end_at', $old['end_at'] ?? 0);
    if (!$start) fail(400, 'Enter when it started');
    if ($start > $now) fail(400, 'The start can’t be in the future');
    if (!$running) {
        if (!$end) fail(400, 'Enter when it ended');
        if ($end <= $start) fail(400, 'The end must be after the start');
        if ($end > $now + 60) fail(400, 'The end can’t be in the future');
        if (($end - $start) / 60 > FAST_MANUAL_MAX_MIN) fail(400, 'A fast can be up to 7 days');
    }
    $f = fasting_settings($uid);
    $plan = (string) param('plan', $old['plan'] ?? $f['plan']);
    if (!isset(FAST_PLANS[$plan]) && $plan !== 'custom') fail(400, 'Unknown plan');
    $target = $plan === 'custom' ? (int) param('target_min', $old['target_min'] ?? $f['custom_min']) : FAST_PLANS[$plan];
    if ($target < 60 || $target > FAST_MANUAL_MAX_MIN) fail(400, 'A goal is 1 hour to 7 days');
    fast_check_overlap($uid, $start, $end, $id);
    $data = ['start_at' => $start, 'end_at' => $end, 'target_min' => $target, 'plan' => $plan, 'note' => param('note') !== null ? (mb_substr(trim((string) param('note')), 0, 200) ?: null) : ($old['note'] ?? null)];
    // A scheduled fast you change becomes yours: it no longer ends on its own.
    if ($old && $old['source'] === 'schedule' && ((int) $old['start_at'] !== $start || (int) $old['target_min'] !== $target)) $data['source'] = 'timer';
    if ($old) db_update('fasts', $data, ['id' => $id]);
    else $id = db_insert('fasts', $data + ['user_id' => $uid, 'source' => 'manual', 'sched_key' => null, 'notified' => '', 'created_at' => $now]);
    return ['fast' => fast_out(q_one('SELECT * FROM fasts WHERE id = ?', [$id])), 'goals_done' => fasting_goal_news($uid)];
}

function route_fasting_delete(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    $r = q_one('SELECT * FROM fasts WHERE id = ? AND user_id = ?', [(int) param('id'), $uid]);
    if (!$r) fail(404, 'That fast isn’t there any more');
    q('DELETE FROM fasts WHERE id = ?', [$r['id']]);
    // A deleted scheduled fast keeps its day claimed so the schedule doesn't start it again.
    if ($r['sched_key']) db_insert('fasts', ['user_id' => $uid, 'start_at' => (int) $r['start_at'], 'end_at' => (int) $r['start_at'], 'target_min' => (int) $r['target_min'], 'plan' => $r['plan'],
        'source' => 'void', 'sched_key' => $r['sched_key'], 'note' => null, 'notified' => 'goal,half', 'created_at' => time()]);
    return ['deleted' => fast_out($r)];
}

/** Restores a deleted fast (the Undo after deleting). */
function route_fasting_restore(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    $start = (int) param('start_at'); $end = param('end_at') === null ? null : (int) param('end_at');
    if (!$start) fail(400, 'Nothing to restore');
    q("DELETE FROM fasts WHERE user_id = ? AND source = 'void' AND start_at = ?", [$uid, $start]);
    fast_check_overlap($uid, $start, $end);
    $id = db_insert('fasts', ['user_id' => $uid, 'start_at' => $start, 'end_at' => $end, 'target_min' => (int) param('target_min', 960), 'plan' => (string) param('plan', '16:8'),
        'source' => in_array(param('source'), ['timer', 'schedule', 'manual'], true) ? param('source') : 'manual', 'sched_key' => null, 'note' => param('note') ? mb_substr((string) param('note'), 0, 200) : null,
        'notified' => 'goal,half', 'created_at' => time()]);
    return ['fast' => fast_out(q_one('SELECT * FROM fasts WHERE id = ?', [$id]))];
}

/** Marks goals as celebrated, so the finish sheet shows once. */
function route_goals_celebrated(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    foreach ((array) param('ids', []) as $id) q('UPDATE goals SET celebrated = 1 WHERE id = ? AND user_id = ?', [(int) $id, $uid]);
    return ['ok' => true];
}

/**
 * Called after any write: when food with calories went into today's log while a fast runs, the answer carries
 * `fasting_prompt` so the app can ask whether to end the fast.
 */
function fasting_after_write(int $uid, string $route, int $afterId, $out) {
    if (!is_array($out) || $route === 'diary/restore' || str_starts_with($route, 'fasting/')) return $out;
    $open = q_one('SELECT * FROM fasts WHERE user_id = ? AND end_at IS NULL LIMIT 1', [$uid]);
    if (!$open) return $out;
    if (!fasting_settings($uid)['food_ends']) return $out;
    $kcal = (float) q_val('SELECT COALESCE(SUM(kcal), 0) FROM diary_entries WHERE user_id = ? AND date = ? AND id > ?', [$uid, today(), $afterId]);
    if ($kcal > FAST_FOOD_KCAL) $out['fasting_prompt'] = fast_out($open) + ['kcal' => round($kcal)];
    return $out;
}

/** Fasting notifications: the goal, halfway, the eating window closing, and (when the schedule asks first) its start. */
function fasting_reminders(int $uid, int $now, callable $send, callable $mark, callable $sent): void {
    fasting_tick($uid, $now);
    $f = fasting_settings($uid);
    $hm = fn($m) => $m % 60 ? sprintf('%d h %02d', intdiv($m, 60), $m % 60) : intdiv($m, 60) . ' h';
    foreach (q_all("SELECT * FROM fasts WHERE user_id = ? AND source != 'void' AND start_at >= ? AND (end_at IS NULL OR end_at >= start_at + target_min * 60 - 60)", [$uid, $now - 8 * 86400]) as $r) {
        $flags = array_filter(explode(',', (string) $r['notified']));
        $goalAt = (int) $r['start_at'] + (int) $r['target_min'] * 60;
        $set = function (string $flag) use (&$flags, $r) { $flags[] = $flag; db_update('fasts', ['notified' => implode(',', array_unique($flags))], ['id' => $r['id']]); };
        if (!in_array('goal', $flags, true) && $now >= $goalAt && $now < $goalAt + 3600) {
            $set('goal');
            if ($f['notify']['goal']) $send("fast_goal:{$r['id']}", ['title' => 'Fasting goal reached', 'body' => $hm((int) $r['target_min']) . ' done.' . ($r['end_at'] === null ? ' End your fast when you’re ready to eat.' : ' Your eating window is open.'), 'url' => '#/food/fasting']);
        }
        $half = (int) $r['start_at'] + (int) $r['target_min'] * 30;
        if ($r['end_at'] === null && !in_array('half', $flags, true) && $now >= $half && $now < $goalAt) {
            $set('half');
            if ($f['notify']['half']) $send("fast_half:{$r['id']}", ['title' => 'Halfway there', 'body' => $hm((int) round($r['target_min'] / 2)) . ' fasted, ' . date('g:i a', $goalAt) . ' to go.', 'url' => '#/food/fasting']);
        }
    }
    $sc = $f['schedule'];
    if (!$sc['on']) return;
    $open = fast_open($uid);
    foreach (fast_sched_between($sc, $now - 3600, $now + 3600) as [$d, $st, $en]) {
        $key = "fast_close:$d";
        if ($f['notify']['close'] && !$open && $now >= $st - 30 * 60 && $now < $st && !$sent($key)) {
            $send($key, ['title' => 'Eating window closes in ' . max(1, (int) ceil(($st - $now) / 60)) . ' min', 'body' => 'Your fast starts at ' . date('g:i a', $st) . '.', 'url' => '#/food/fasting']);
        }
        $ask = "fast_ask:$d";
        if ($sc['confirm'] && !$open && $now >= $st && $now < $st + 3600 && !$sent($ask) && !q_one('SELECT id FROM fasts WHERE user_id = ? AND sched_key = ?', [$uid, $d])) {
            $send($ask, ['title' => 'Start your fast?', 'body' => 'Scheduled ' . date('g:i a', $st) . ' to ' . date('g:i a', $en) . '. Tap to start it.', 'url' => "#/food/fasting?start=$d"]);
        }
    }
}
