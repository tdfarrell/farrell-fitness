<?php
// Apple Health, through an iPhone Shortcut. The Shortcut reads steps, active energy, exercise
// minutes, resting heart rate, VO2 max, heart rate recovery and heart rate from Health and posts
// them here with the same private key as the scale. Lists from Shortcuts arrive as text with one
// value per line, or as JSON arrays; each list has a matching list of dates.

/** The daily numbers the Shortcut can send: field => [column, how several readings on one day combine, low, high]. */
const HEALTH_METRICS = [
    'steps' => ['steps', 'sum', 0, 150000],
    'active_kcal' => ['active_kcal', 'sum', 0, 15000],
    'exercise_min' => ['exercise_min', 'sum', 0, 1440],
    'rhr' => ['rhr', 'mean', 25, 140],
    'vo2' => ['vo2max', 'last', 10, 95],
    'hrr' => ['hrr', 'last', 1, 120],
];
const HR_KEEP_DAYS = 400;

/** Apple Health (the iPhone Shortcut) is switched off unless the server config turns it on. Its data stays, unused. */
function apple_health_enabled(): bool { return !empty(config()['apple_health']['enabled']); }

/** Checks the sync key (Bearer header or "key" in the body) and returns its row. Rate-limited per IP. */
function sync_key_row(): array {
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') fail(405, 'Use POST');
    $ip = client_ip();
    q('DELETE FROM login_attempts WHERE ts < ?', [time() - 900]);
    if ((int) q_val('SELECT COUNT(*) FROM login_attempts WHERE ip = ?', [$ip]) >= 8) fail(429, 'Too many attempts. Wait 15 minutes.');
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    $key = preg_match('/^Bearer\s+(\S+)$/i', $auth, $m) ? $m[1] : trim((string) param('key', ''));
    $row = $key !== '' ? q_one('SELECT * FROM sync_keys WHERE key_hash = ?', [hash('sha256', $key)]) : null;
    if (!$row) { db_insert('login_attempts', ['ip' => $ip, 'ts' => time()]); fail(401, 'Unknown sync key. Make a new one in Settings > Reminders and sync.'); }
    return $row;
}

/** A list from Shortcuts: a JSON array, or text with one item per line (what a list in a Text field becomes). */
function shortcut_list($v): array {
    if ($v === null) return [];
    if (is_array($v)) return array_values(array_map(fn($x) => is_scalar($x) ? (string) $x : '', $v));
    if (is_int($v) || is_float($v)) return [(string) $v];
    $v = trim((string) $v);
    if ($v === '') return [];
    return array_values(array_filter(array_map('trim', preg_split('/\r\n|\r|\n/', $v)), fn($x) => $x !== ''));
}

/**
 * A date and time from Shortcuts as a Unix time. Handles ISO 8601 and the iPhone's own wording,
 * such as "Dec 2, 2026 at 6:02 PM" (with the narrow no-break space iOS puts before PM). Null if unreadable.
 */
function shortcut_time(string $v): ?int {
    $v = trim(str_replace(["\u{202F}", "\u{00A0}", ' at ', ' um ', ' à '], ' ', $v));
    if ($v === '') return null;
    if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) $v .= ' 12:00';
    $t = strtotime($v);
    return $t === false ? null : $t;
}

/**
 * POST api/?r=sync/health. Fields (each list with a "_dates" list in the same order):
 *   steps, active_kcal, exercise_min, rhr, vo2, hrr (daily numbers; Group By Day in the Shortcut),
 *   hr (heart rate samples, any number of them).
 * Also takes weight, unit, date and body_fat, like the scale Shortcut, so one Shortcut can do both.
 */
function route_sync_health(): array {
    $row = sync_key_row();
    $uid = (int) $row['user_id'];
    $today = today();
    $out = ['ok' => true, 'days' => 0, 'heart_rate_minutes' => 0];

    // Daily numbers, for the kinds switched on in Settings > Reminders and sync.
    $on = get_settings($uid)['health'] ?? [];
    $switch = ['steps' => 'steps', 'active_kcal' => 'energy', 'exercise_min' => 'energy', 'rhr' => 'rhr', 'vo2' => 'vo2', 'hrr' => 'hrr'];
    $byDay = [];
    foreach (HEALTH_METRICS as $field => [$col, $how, $lo, $hi]) {
        if (($on[$switch[$field]] ?? true) === false) continue;
        $vals = shortcut_list(param($field));
        $dates = shortcut_list(param($field . '_dates'));
        if (!$vals) continue;
        $acc = [];
        foreach ($vals as $i => $raw) {
            $n = loose_number($raw);
            // Zeros are the Shortcut's filler for days without data (Fill Missing), never a real reading.
            if ($n === null || $n <= 0 || $n < $lo || $n > $hi) continue;
            $t = isset($dates[$i]) ? shortcut_time($dates[$i]) : (count($vals) === 1 ? time() : null);
            if ($t === null) continue;
            $d = date('Y-m-d', $t);
            if ($d > $today) continue;
            $acc[$d][] = [$t, $n];
        }
        foreach ($acc as $d => $list) {
            usort($list, fn($a, $b) => $a[0] <=> $b[0]);
            $nums = array_column($list, 1);
            $v = $how === 'sum' ? array_sum($nums) : ($how === 'mean' ? array_sum($nums) / count($nums) : end($nums));
            if ($v > $hi) continue;
            $byDay[$d][$col] = $col === 'steps' ? (int) round($v) : round($v, 1);
        }
    }
    foreach ($byDay as $d => $cols) db_upsert('health_daily', ['user_id' => $uid, 'date' => $d], $cols + ['updated_at' => time()]);
    $out['days'] = count($byDay);

    // Heart rate, averaged into minutes.
    $hr = shortcut_list(param('hr'));
    $hrDates = shortcut_list(param('hr_dates'));
    if ($hr && $hrDates && ($on['hr'] ?? true) !== false) {
        $mins = [];
        $n = min(count($hr), count($hrDates), 40000);
        for ($i = 0; $i < $n; $i++) {
            $b = loose_number($hr[$i]);
            $t = shortcut_time($hrDates[$i]);
            if ($b === null || $t === null || $b < 25 || $b > 240 || $t > time() + 300) continue;
            $m = intdiv($t, 60) * 60;
            $mins[$m][] = $b;
        }
        if ($mins) {
            ksort($mins);
            $first = array_key_first($mins); $last = array_key_last($mins);
            $pdo = db();
            $pdo->beginTransaction();
            try {
                q('DELETE FROM hr_minutes WHERE user_id = ? AND ts BETWEEN ? AND ?', [$uid, $first, $last]);
                $rows = [];
                foreach ($mins as $ts => $list) $rows[] = [$uid, $ts, (int) round(array_sum($list) / count($list))];
                foreach (array_chunk($rows, 400) as $chunk) {
                    q('INSERT INTO hr_minutes (user_id, ts, bpm) VALUES ' . implode(',', array_fill(0, count($chunk), '(?,?,?)')), array_merge(...$chunk));
                }
                q('DELETE FROM hr_minutes WHERE user_id = ? AND ts < ?', [$uid, time() - HR_KEEP_DAYS * 86400]);
                $pdo->commit();
            } catch (Throwable $e) { $pdo->rollBack(); throw $e; }
            $out['heart_rate_minutes'] = count($mins);
        }
    }

    // A weigh-in, if the Shortcut sends one too.
    $weightMsg = null;
    if (param('weight') !== null && param('weight') !== '') {
        try {
            $saved = save_scale_samples($uid, [['weight' => param('weight'), 'unit' => param('unit'), 'date' => param('date'), 'body_fat' => param('body_fat')]], false);
            if ($saved) $weightMsg = 'a weigh-in';
        } catch (HttpError $e) { $out['weight_error'] = $e->getMessage(); }
    }

    $out['received'] = health_received();
    if (!$out['days'] && !$out['heart_rate_minutes'] && !$weightMsg) fail(400, 'Nothing to save. Check that the Shortcut sends steps, steps_dates and the other fields. Received: ' . json_encode($out['received'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    q('UPDATE sync_keys SET last_used_at = ?, uses = uses + 1 WHERE id = ?', [time(), $row['id']]);
    db_meta_set("health_sync_$uid", (string) time());
    $parts = [];
    if ($out['days']) $parts[] = $out['days'] . ' day' . ($out['days'] === 1 ? '' : 's');
    if ($out['heart_rate_minutes']) $parts[] = number_format($out['heart_rate_minutes']) . ' minutes of heart rate';
    if ($weightMsg) $parts[] = 'a weigh-in';
    $out['message'] = 'Saved ' . implode(', ', $parts);
    return $out;
}

/** What the Shortcut sent, per field: how many items and the first one, so a setup mistake is visible in its result. */
function health_received(): array {
    $got = [];
    foreach (array_merge(array_keys(HEALTH_METRICS), ['hr']) as $f) {
        foreach ([$f, $f . '_dates'] as $k) {
            $raw = param($k);
            if ($raw === null || $raw === '' || $raw === []) continue;
            $list = shortcut_list($raw);
            $first = (string) ($list[0] ?? (is_scalar($raw) ? $raw : json_encode($raw)));
            $got[$k] = count($list) . ' × ' . mb_substr($first, 0, 40);
        }
    }
    return $got;
}

function health_daily_out(array $r): array {
    $f = fn($k) => $r[$k] === null ? null : (float) $r[$k];
    return ['date' => $r['date'], 'steps' => $r['steps'] === null ? null : (int) $r['steps'], 'active_kcal' => $f('active_kcal'), 'exercise_min' => $f('exercise_min'),
        'rhr' => $f('rhr'), 'vo2max' => $f('vo2max'), 'hrr' => $f('hrr')];
}

/**
 * Daily activity numbers by date (steps, active energy, exercise minutes, resting heart rate, VO2 max,
 * recovery) for the summary, Output and Insights: from Apple Health when it's on, otherwise from WHOOP.
 */
function health_daily_between(int $uid, string $from, string $to): array {
    if (!apple_health_enabled()) return whoop_enabled() ? whoop_daily_vitals($uid, $from, $to) : [];
    $out = [];
    foreach (q_all('SELECT * FROM health_daily WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date', [$uid, $from, $to]) as $r) $out[$r['date']] = health_daily_out($r) + ['source' => 'health'];
    return $out;
}

/** Heart rate minutes between two Unix times: [ts => bpm]. Apple Health only; WHOOP shares zones per workout, not minutes. */
function hr_between(int $uid, int $from, int $to): array {
    if (!apple_health_enabled()) return [];
    $out = [];
    foreach (q_all('SELECT ts, bpm FROM hr_minutes WHERE user_id = ? AND ts BETWEEN ? AND ? ORDER BY ts', [$uid, $from, $to]) as $r) $out[(int) $r['ts']] = (int) $r['bpm'];
    return $out;
}

function health_sync_last(int $uid): ?int {
    $v = db_meta_get("health_sync_$uid");
    return $v ? (int) $v : null;
}

/** Settings > Reminders and sync > Apple Health. */
function route_health_sync_status(int $uid, string $m) {
    $k = q_one('SELECT created_at, last_used_at, uses FROM sync_keys WHERE user_id = ? ORDER BY id DESC LIMIT 1', [$uid]);
    $latest = q_one('SELECT * FROM health_daily WHERE user_id = ? ORDER BY date DESC LIMIT 1', [$uid]);
    return [
        'has_key' => (bool) $k,
        'endpoint' => base_url() . '/api/?r=sync/health',
        'last_sync_at' => health_sync_last($uid),
        'days' => (int) q_val('SELECT COUNT(*) FROM health_daily WHERE user_id = ?', [$uid]),
        'hr_minutes' => (int) q_val('SELECT COUNT(*) FROM hr_minutes WHERE user_id = ?', [$uid]),
        'latest' => $latest ? health_daily_out($latest) : null,
    ];
}
