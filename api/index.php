<?php
// Single entry point for the JSON API: /api/?r=<route>
declare(strict_types=1);

require __DIR__ . '/lib/db.php';
require __DIR__ . '/lib/util.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/settings.php';
require __DIR__ . '/lib/foods.php';
require __DIR__ . '/lib/whoop.php';
require __DIR__ . '/lib/plans.php';
require __DIR__ . '/lib/cardio.php';
require __DIR__ . '/lib/health.php';
require __DIR__ . '/lib/habits.php';
require __DIR__ . '/lib/photos.php';
require __DIR__ . '/lib/backup.php';
require __DIR__ . '/lib/push.php';
require __DIR__ . '/lib/reminders.php';
require __DIR__ . '/lib/rest.php';
require __DIR__ . '/lib/stretch.php';
require __DIR__ . '/lib/schedule.php';
require __DIR__ . '/lib/sync.php';
require __DIR__ . '/lib/applehealth.php';
require __DIR__ . '/lib/daytime.php';
require __DIR__ . '/lib/records.php';
require __DIR__ . '/lib/circuits.php';
require __DIR__ . '/lib/blocks.php';
require __DIR__ . '/lib/game.php';
require __DIR__ . '/lib/review.php';
require __DIR__ . '/lib/calendar.php';
require __DIR__ . '/lib/fasting.php';
require __DIR__ . '/lib/output.php';
require __DIR__ . '/lib/report.php';
require __DIR__ . '/lib/nutrition.php';
require __DIR__ . '/lib/seed.php';
require __DIR__ . '/lib/admin.php';

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');

$route = trim((string) ($_GET['r'] ?? ''), '/');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    config();
    ensure_schema();
    // Routes that do their own auth / produce non-JSON output.
    if (str_starts_with($route, 'whoop/') && !whoop_enabled()) fail(404, 'WHOOP is turned off');
    if (in_array($route, ['sync/health', 'health/sync/status'], true) && !apple_health_enabled()) fail(404, 'Apple Health is turned off');
    if ($route === 'whoop/connect') { route_whoop_connect(); exit; }
    if ($route === 'whoop/callback') { route_whoop_callback(); exit; }
    if ($route === 'cron/whoop') { json_out(route_cron_whoop()); exit; }
    if ($route === 'cron/tick') { cron_key_check(); json_out(run_tick()); exit; }
    // The scale Shortcut signs in with its own key instead of a session.
    if ($route === 'sync/scale') { json_out(route_sync_scale()); exit; }
    if ($route === 'sync/health') { json_out(route_sync_health()); exit; }
    // The calendar subscription link: its secret is the key, so Google can fetch it without signing in.
    if ($route === 'calendar/feed') { calendar_feed(); exit; }

    require_csrf_header();

    if ($route === 'auth/status') {
        $uid = current_user_id();
        json_out(['user' => $uid ? auth_user_out(session_user($uid)) : null]);
        exit;
    }
    if ($route === 'auth/login') {
        if ($method !== 'POST') fail(405, 'Use POST');
        json_out(['user' => login(req_str('username', 80), (string) param('password', ''), (bool) param('remember', true))]);
        exit;
    }
    if ($route === 'auth/logout') { logout(); json_out(['ok' => true]); exit; }

    $uid = require_user();
    // Someone signed in with a temporary password has to choose their own first.
    if ($route !== 'auth/set_password' && (int) q_val('SELECT must_change_pw FROM users WHERE id = ?', [$uid])) fail(403, 'Choose a new password to continue');
    $handler = 'route_' . str_replace(['/', '-'], '_', $route);
    if ($route === '' || !preg_match('/^[a-z_\/-]+$/', $route) || !function_exists($handler)) fail(404, 'Unknown route');
    // While a fast runs, note the last food entry so food logged by this request can ask to end it.
    $d0 = $method === 'POST' && function_exists('fasting_after_write') && q_one('SELECT id FROM fasts WHERE user_id = ? AND end_at IS NULL LIMIT 1', [$uid])
        ? (int) q_val('SELECT COALESCE(MAX(id), 0) FROM diary_entries WHERE user_id = ?', [$uid]) : null;
    $out = $handler($uid, $method);
    if ($d0 !== null) $out = fasting_after_write($uid, $route, $d0, $out);
    json_out($out);
} catch (HttpError $e) {
    json_out(['error' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    error_log('[farrell-fitness] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    json_out(['error' => 'Server error. Details are in the PHP error log.'], 500);
}

/* ---------- account & settings ---------- */

function route_auth_password(int $uid, string $m) {
    $cur = (string) param('current', '');
    $new = (string) param('new', '');
    $hash = q_val('SELECT password_hash FROM users WHERE id = ?', [$uid]);
    if (!password_verify($cur, $hash)) fail(400, 'Current password is incorrect');
    if (strlen($new) < 10) fail(400, 'New password must be at least 10 characters');
    set_own_password($uid, $new);
    return ['ok' => true];
}

/** Change your own username and display name. Needs your current password. */
function route_auth_account(int $uid, string $m) {
    $row = q_one('SELECT * FROM users WHERE id = ?', [$uid]);
    if (!password_verify((string) param('current', ''), $row['password_hash'])) fail(400, 'Current password is incorrect');
    $data = [];
    if (param('username') !== null) {
        $u = clean_username(param('username'));
        if (q_val('SELECT id FROM users WHERE LOWER(username) = ? AND id <> ?', [$u, $uid])) fail(400, 'That username is taken');
        $data['username'] = $u;
    }
    if (param('name') !== null) $data['display_name'] = mb_substr(trim((string) param('name')), 0, 80) ?: null;
    if ($data) db_update('users', $data, ['id' => $uid]);
    return ['user' => auth_user_out(session_user($uid))];
}

/** Saves a new password, signs out every other device and keeps this one signed in. */
function set_own_password(int $uid, string $new): void {
    if (strlen($new) < 10) fail(400, 'New password must be at least 10 characters');
    db_update('users', ['password_hash' => password_hash($new, PASSWORD_DEFAULT), 'must_change_pw' => 0], ['id' => $uid]);
    end_sessions($uid);
    $u = session_user($uid);
    begin_session($u);
    issue_remember_token($uid);
}

/** After signing in with a temporary password: choose your own, without retyping the temporary one. */
function route_auth_set_password(int $uid, string $m) {
    if (!(int) q_val('SELECT must_change_pw FROM users WHERE id = ?', [$uid])) fail(400, 'Change your password in Settings');
    $new = (string) param('new', '');
    $u = q_one('SELECT username FROM users WHERE id = ?', [$uid]);
    if (strcasecmp($new, $u['username']) === 0) fail(400, "Your password can't be your username");
    set_own_password($uid, $new);
    return ['user' => auth_user_out(session_user($uid))];
}

function route_settings(int $uid, string $m) {
    if ($m === 'POST') return ['settings' => save_settings($uid, body())];
    return ['settings' => get_settings($uid)];
}

/* ---------- food diary ---------- */

function entry_out(array $e): array {
    foreach (['id', 'food_id'] as $k) $e[$k] = $e[$k] === null ? null : (int) $e[$k];
    foreach (['grams', 'quantity', 'kcal', 'protein', 'carbs', 'fat', 'fiber'] as $k) $e[$k] = $e[$k] === null ? null : (float) $e[$k];
    $e['upf'] = isset($e['upf']) && $e['upf'] !== null ? (float) $e['upf'] : null;
    $e['micros'] = !empty($e['micros']) ? json_decode($e['micros'], true) : null;
    unset($e['user_id']);
    return $e;
}

function route_diary(int $uid, string $m) {
    $date = req_date();
    $entries = array_map('entry_out', q_all('SELECT * FROM diary_entries WHERE user_id = ? AND date = ? ORDER BY id', [$uid, $date]));
    $day = q_one('SELECT status, note FROM days WHERE user_id = ? AND date = ?', [$uid, $date]);
    return ['date' => $date, 'entries' => $entries, 'status' => $day['status'] ?? 'auto', 'note' => $day['note'] ?? null];
}

function food_for_entry(int $uid, $food): array {
    if (is_numeric($food)) {
        $row = q_one('SELECT * FROM foods WHERE id = ? AND user_id = ?', [(int) $food, $uid]);
        if (!$row) fail(404, 'Food not found');
        return $row;
    }
    if (!is_array($food)) fail(400, 'Missing food');
    if (!empty($food['id'])) return food_for_entry($uid, (int) $food['id']);
    $id = save_food($uid, $food);
    return q_one('SELECT * FROM foods WHERE id = ?', [$id]);
}

function route_diary_add(int $uid, string $m) {
    $date = req_date();
    $meal = req_str('meal', 32);
    $quick = param('quick');
    if (is_array($quick)) {
        $n = fn($k) => max(0, (float) ($quick[$k] ?? 0));
        $id = db_insert('diary_entries', [
            'user_id' => $uid, 'date' => $date, 'meal' => $meal, 'food_id' => null,
            'name' => mb_substr(trim((string) ($quick['name'] ?? '')) ?: 'Quick add', 0, 255), 'brand' => null,
            'grams' => null, 'quantity' => 1, 'portion_label' => null,
            'kcal' => $n('kcal') ?: ($n('protein') * 4 + $n('carbs') * 4 + $n('fat') * 9),
            'protein' => $n('protein'), 'carbs' => $n('carbs'), 'fat' => $n('fat'), 'fiber' => null,
            'micros' => null, 'created_at' => time(),
        ]);
        return ['entry' => entry_out(q_one('SELECT * FROM diary_entries WHERE id = ?', [$id]))];
    }
    $f = food_for_entry($uid, param('food'));
    $grams = req_num('grams');
    if ($grams <= 0 || $grams > 10000) fail(400, 'Amount must be between 0 and 10,000 g');
    $k = $grams / 100;
    $id = db_insert('diary_entries', [
        'user_id' => $uid, 'date' => $date, 'meal' => $meal, 'food_id' => (int) $f['id'],
        'name' => $f['name'], 'brand' => $f['brand'], 'grams' => $grams,
        'quantity' => opt_num('quantity', 1), 'portion_label' => param('portion_label') ? mb_substr((string) param('portion_label'), 0, 120) : null,
        'kcal' => round($f['kcal'] * $k, 1), 'protein' => round($f['protein'] * $k, 1),
        'carbs' => round($f['carbs'] * $k, 1), 'fat' => round($f['fat'] * $k, 1),
        'fiber' => $f['fiber'] === null ? null : round($f['fiber'] * $k, 1),
        'micros' => entry_micros($f, $grams),
        'upf' => isset($f['upf']) && $f['upf'] !== null ? (float) $f['upf'] : null,
        'created_at' => time(),
    ]);
    q('UPDATE foods SET use_count = use_count + 1, last_used_at = ? WHERE id = ?', [time(), $f['id']]);
    return ['entry' => entry_out(q_one('SELECT * FROM diary_entries WHERE id = ?', [$id]))];
}

function route_diary_update(int $uid, string $m) {
    $id = (int) req_num('id');
    $e = q_one('SELECT * FROM diary_entries WHERE id = ? AND user_id = ?', [$id, $uid]);
    if (!$e) fail(404, 'Entry not found');
    $data = [];
    if (param('meal')) $data['meal'] = req_str('meal', 32);
    if (param('date')) $data['date'] = req_date();
    $grams = opt_num('grams');
    if ($grams !== null && $e['grams'] > 0) {
        $ratio = $grams / $e['grams'];
        foreach (['kcal', 'protein', 'carbs', 'fat', 'fiber'] as $k) {
            if ($e[$k] !== null) $data[$k] = round($e[$k] * $ratio, 1);
        }
        if (!empty($e['micros'])) {
            $mm = json_decode($e['micros'], true) ?: [];
            foreach ($mm as $mk => $mv) $mm[$mk] = round($mv * $ratio, 3);
            $data['micros'] = json_encode($mm);
        }
        $data['grams'] = $grams;
        $data['quantity'] = opt_num('quantity', (float) $e['quantity']);
        $data['portion_label'] = param('portion_label', $e['portion_label']);
    } elseif ($e['food_id'] === null) {
        // Quick-add entries edit their numbers directly.
        foreach (['kcal', 'protein', 'carbs', 'fat'] as $k) if (($v = opt_num($k)) !== null) $data[$k] = $v;
        if (param('name')) $data['name'] = req_str('name');
    }
    if ($data) db_update('diary_entries', $data, ['id' => $id]);
    return ['entry' => entry_out(q_one('SELECT * FROM diary_entries WHERE id = ?', [$id]))];
}

function route_diary_delete(int $uid, string $m) {
    $row = q_one('SELECT * FROM diary_entries WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    q('DELETE FROM diary_entries WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    if ($row) unset($row['user_id']);
    return ['ok' => true, 'deleted' => $row ?: null];
}

/** Puts back an entry removed with diary/delete (the Undo in the toast). Only known columns are taken. */
function route_diary_restore(int $uid, string $m) {
    $e = (array) param('entry', []);
    $date = valid_date((string) ($e['date'] ?? ''));
    $num = fn($k) => isset($e[$k]) && is_numeric($e[$k]) ? (float) $e[$k] : null;
    $foodId = isset($e['food_id']) && is_numeric($e['food_id']) ? (int) $e['food_id'] : null;
    if ($foodId && !q_one('SELECT id FROM foods WHERE id = ? AND (user_id = ? OR user_id IS NULL)', [$foodId, $uid])) $foodId = null;
    $id = db_insert('diary_entries', [
        'user_id' => $uid, 'date' => $date, 'meal' => mb_substr((string) ($e['meal'] ?? 'Snacks'), 0, 32), 'food_id' => $foodId,
        'name' => mb_substr((string) ($e['name'] ?? 'Food'), 0, 255), 'brand' => isset($e['brand']) ? mb_substr((string) $e['brand'], 0, 255) : null,
        'grams' => $num('grams'), 'quantity' => $num('quantity') ?? 1, 'portion_label' => isset($e['portion_label']) ? mb_substr((string) $e['portion_label'], 0, 120) : null,
        'kcal' => max(0, $num('kcal') ?? 0), 'protein' => max(0, $num('protein') ?? 0), 'carbs' => max(0, $num('carbs') ?? 0), 'fat' => max(0, $num('fat') ?? 0),
        'fiber' => $num('fiber'), 'micros' => isset($e['micros']) && is_string($e['micros']) ? mb_substr($e['micros'], 0, 20000) : null,
        'upf' => $num('upf'), 'created_at' => isset($e['created_at']) && is_numeric($e['created_at']) ? (int) $e['created_at'] : time(),
    ]);
    return ['entry' => entry_out(q_one('SELECT * FROM diary_entries WHERE id = ?', [$id]))];
}

/** What each meal held on another day, for "Same as yesterday" buttons. */
function route_diary_meals(int $uid, string $m) {
    $date = valid_date((string) param('date', today()));
    $out = [];
    foreach (q_all('SELECT meal, name, kcal FROM diary_entries WHERE user_id = ? AND date = ? ORDER BY id', [$uid, $date]) as $r) {
        $o = &$out[$r['meal']];
        $o ??= ['count' => 0, 'kcal' => 0, 'names' => []];
        $o['count']++; $o['kcal'] += (float) $r['kcal'];
        if (count($o['names']) < 4) $o['names'][] = $r['name'];
        unset($o);
    }
    foreach ($out as &$o) $o['kcal'] = round($o['kcal']); unset($o);
    return ['date' => $date, 'meals' => $out];
}

function route_diary_copy(int $uid, string $m) {
    $from = valid_date((string) param('from'));
    $to = valid_date((string) param('to'));
    $meal = param('meal');
    $rows = q_all('SELECT * FROM diary_entries WHERE user_id = ? AND date = ?' . ($meal ? ' AND meal = ?' : ''),
        $meal ? [$uid, $from, $meal] : [$uid, $from]);
    foreach ($rows as $r) {
        unset($r['id']);
        $r['date'] = $to;
        $r['created_at'] = time();
        db_insert('diary_entries', $r);
    }
    return ['copied' => count($rows)];
}

function route_day_status(int $uid, string $m) {
    $status = (string) param('status', 'auto');
    if (!in_array($status, ['auto', 'complete', 'fasted', 'exclude'], true)) fail(400, 'Unknown status');
    db_upsert('days', ['user_id' => $uid, 'date' => req_date()], ['status' => $status]);
    return ['ok' => true, 'status' => $status];
}

/* ---------- foods ---------- */

function route_foods_search(int $uid, string $m) {
    $q = trim((string) param('q', ''));
    if (mb_strlen($q) < 2) return ['mine' => [], 'results' => [], 'error' => null];
    return search_foods($uid, mb_substr($q, 0, 100));
}

function route_foods_detail(int $uid, string $m) {
    $id = (string) param('id', '');
    $local = q_one("SELECT * FROM foods WHERE user_id = ? AND source = 'usda' AND source_id = ?", [$uid, $id]);
    $detail = usda_detail($id);
    if ($local) $detail['id'] = (int) $local['id'];
    return ['food' => $detail];
}

function route_foods_barcode(int $uid, string $m) {
    $f = barcode_lookup($uid, (string) param('code', ''));
    if (!$f) fail(404, 'No match for that barcode. Create it as your own food instead.');
    return ['food' => $f];
}

function route_foods_mine(int $uid, string $m) {
    $rows = q_all('SELECT * FROM foods WHERE user_id = ? AND archived = 0 ORDER BY ' .
        (param('sort') === 'recent' ? 'last_used_at DESC' : 'use_count DESC, name') . ' LIMIT 200', [$uid]);
    $kind = param('kind');
    $out = array_map('food_row_out', $rows);
    if ($kind === 'custom') $out = array_values(array_filter($out, fn($f) => $f['source'] === 'custom'));
    if ($kind === 'recipe') $out = array_values(array_filter($out, fn($f) => $f['source'] === 'recipe'));
    if (param('sort') === 'recent') $out = array_values(array_filter($out, fn($f) => $f['use_count'] > 0));
    // Usual foods for a meal: how often each was logged at that meal in the last 90 days, most first.
    $meal = param('meal');
    if (param('sort') === 'recent' && is_string($meal) && $meal !== '') {
        $counts = [];
        foreach (q_all('SELECT food_id, COUNT(*) n FROM diary_entries WHERE user_id = ? AND meal = ? AND date >= ? AND food_id IS NOT NULL GROUP BY food_id',
            [$uid, mb_substr($meal, 0, 32), date('Y-m-d', strtotime(today() . ' -90 days'))]) as $r) $counts[(int) $r['food_id']] = (int) $r['n'];
        foreach ($out as &$f) $f['meal_count'] = $counts[$f['id']] ?? 0;
        unset($f);
        usort($out, fn($a, $b) => $b['meal_count'] <=> $a['meal_count']); // stable: ties keep most-recent-first
    }
    return ['foods' => $out];
}

function route_foods_save(int $uid, string $m) {
    $f = (array) param('food', []);
    if (!in_array($f['source'] ?? 'custom', ['custom', 'recipe'], true)) $f['source'] = 'custom';
    $id = save_food($uid, $f);
    return ['food' => food_row_out(q_one('SELECT * FROM foods WHERE id = ?', [$id]))];
}

function route_foods_delete(int $uid, string $m) {
    db_update('foods', ['archived' => 1], ['id' => (int) req_num('id'), 'user_id' => $uid]);
    return ['ok' => true];
}

/* ---------- weight ---------- */

function route_weights(int $uid, string $m) {
    $from = valid_date((string) param('from', date('Y-m-d', strtotime('-365 days'))));
    $to = valid_date((string) param('to', today()));
    $rows = q_all('SELECT date, weight_kg, body_fat, source FROM weights WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date', [$uid, $from, $to]);
    return ['weights' => array_map(fn($r) => ['date' => $r['date'], 'weight_kg' => (float) $r['weight_kg'], 'body_fat' => $r['body_fat'] === null ? null : (float) $r['body_fat'], 'source' => $r['source'] ?: 'manual'], $rows)];
}

function route_weights_save(int $uid, string $m) {
    $kg = req_num('weight_kg');
    if ($kg < 25 || $kg > 350) fail(400, 'That weight looks out of range');
    $bf = opt_num('body_fat');
    db_upsert('weights', ['user_id' => $uid, 'date' => req_date()], ['weight_kg' => round($kg, 3), 'body_fat' => $bf, 'source' => 'manual']);
    return ['ok' => true];
}

function route_weights_delete(int $uid, string $m) {
    q('DELETE FROM weights WHERE user_id = ? AND date = ?', [$uid, req_date()]);
    return ['ok' => true];
}

/* ---------- training ---------- */

function exercise_out(array $r): array {
    $list = fn($k) => isset($r[$k]) && $r[$k] ? (json_decode($r[$k], true) ?: []) : [];
    $model = empty($r['category']) ? exercise_model_from_legacy($r) : null;
    return ['id' => (int) $r['id'], 'name' => $r['name'], 'muscle' => $r['muscle'], 'equipment' => $r['equipment'], 'kind' => $r['kind'] ?? 'lift',
        'measure' => ($r['measure'] ?? 'reps') === 'time' ? 'time' : 'reps', 'hold_s' => isset($r['hold_s']) && $r['hold_s'] !== null ? (int) $r['hold_s'] : null,
        'per_side' => !empty($r['per_side']),
        'category' => $model['category'] ?? $r['category'],
        'measures' => $model['measures'] ?? ($list('measures') ?: ['reps']),
        'load_type' => $model['load_type'] ?? ($r['load_type'] ?: 'external'),
        'bw_share' => isset($r['bw_share']) && $r['bw_share'] !== null ? (float) $r['bw_share'] : ($model['bw_share'] ?? 0.7),
        'equip_list' => $model['equip_list'] ?? $list('equip_list'),
        'secondary' => $list('secondary'),
        'sides' => $model['sides'] ?? ($r['sides'] ?: 'both'),
        'rep_lo' => isset($r['rep_lo']) && $r['rep_lo'] !== null ? (int) $r['rep_lo'] : null,
        'rep_hi' => isset($r['rep_hi']) && $r['rep_hi'] !== null ? (int) $r['rep_hi'] : null];
}


function route_exercises(int $uid, string $m) {
    $rows = q_all('SELECT ' . EXERCISE_COLS . ' FROM exercises WHERE user_id = ? AND archived = 0 ORDER BY name', [$uid]);
    // The best working set from the last session of each exercise, for the picker.
    $last = [];
    foreach (q_all('SELECT s.exercise_id, w.date, s.weight_kg, s.reps, s.duration_s, s.distance_m, s.kcal, s.height_cm, s.band, s.level, s.rounds FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
        JOIN (SELECT s2.exercise_id ex, MAX(w2.date) d FROM workout_sets s2 JOIN workouts w2 ON w2.id = s2.workout_id WHERE w2.user_id = ? GROUP BY s2.exercise_id) l
          ON l.ex = s.exercise_id AND l.d = w.date
        WHERE w.user_id = ? AND s.warmup = 0', [$uid, $uid]) as $s) {
        $id = (int) $s['exercise_id'];
        $kg = $s['weight_kg'] === null ? null : (float) $s['weight_kg'];
        $sec = $s['duration_s'] === null ? null : (int) $s['duration_s'];
        $better = !isset($last[$id]) || ($kg ?? 0) > ($last[$id]['weight_kg'] ?? 0)
            || (($kg ?? 0) == ($last[$id]['weight_kg'] ?? 0) && (($sec ?? 0) > ($last[$id]['duration_s'] ?? 0) || (int) $s['reps'] > ($last[$id]['reps'] ?? 0)));
        if ($better) $last[$id] = ['date' => $s['date'], 'weight_kg' => $kg, 'reps' => $s['reps'] === null ? null : (int) $s['reps'], 'duration_s' => $sec,
            'distance_m' => $s['distance_m'] === null ? null : (float) $s['distance_m'], 'kcal' => $s['kcal'] === null ? null : (float) $s['kcal'],
            'height_cm' => $s['height_cm'] === null ? null : (float) $s['height_cm'], 'band' => $s['band'] ?: null, 'level' => $s['level'] === null ? null : (float) $s['level'],
            'rounds' => $s['rounds'] === null ? null : (int) $s['rounds']];
    }
    return ['exercises' => array_map(fn($r) => exercise_out($r) + ['last' => $last[(int) $r['id']] ?? null], $rows)];
}

function route_exercises_save(int $uid, string $m) {
    $str = fn($k, $allowed, $def) => in_array(param($k), $allowed, true) ? param($k) : $def;
    // The expanded model, with the older fields kept in step for screens and data that use them.
    $category = $str('category', EXERCISE_CATEGORIES, null);
    $kind = $category ? CATEGORY_KIND[$category] : $str('kind', EXERCISE_KINDS, 'lift');
    if (!$category) $category = ['lift' => 'Strength', 'plyo' => 'Plyometric', 'core' => 'Core', 'carry' => 'Carry', 'olympic' => 'Olympic', 'mobility' => 'Mobility', 'other' => 'Conditioning'][$kind];
    $measures = array_values(array_unique(array_intersect((array) (param('measures') ?? []), SET_MEASURES)));
    if (!$measures) $measures = [param('measure') === 'time' ? 'time' : 'reps'];
    $measures = array_slice($measures, 0, 2);
    $timedOnly = $measures === ['time'];
    $equipList = array_values(array_unique(array_intersect((array) (param('equip_list') ?? []), EQUIPMENT_ALL)));
    if (!$equipList && param('equipment')) $equipList = [normalize_equipment(param('equipment'))];
    $legacyEq = null;
    foreach ($equipList as $e) if (in_array($e, EQUIPMENT, true)) { $legacyEq = $e; break; }
    if (!$legacyEq && $equipList) $legacyEq = in_array('Bodyweight', $equipList, true) || in_array('Pull-up bar', $equipList, true) || in_array('Dip station', $equipList, true) ? 'Bodyweight' : 'Other';
    $sides = $str('sides', EXERCISE_SIDES, param('per_side') ? 'each' : 'both');
    $hold = opt_num('hold_s');
    $lo = opt_num('rep_lo'); $hi = opt_num('rep_hi');
    $share = opt_num('bw_share');
    $secondary = array_values(array_slice(array_filter(array_map(fn($x) => mb_substr(trim((string) $x), 0, 40), (array) (param('secondary') ?? []))), 0, 8));
    $data = ['name' => req_str('name', 120), 'muscle' => param('muscle') ? mb_substr(trim((string) param('muscle')), 0, 60) : null,
        'equipment' => $legacyEq, 'kind' => $kind,
        'measure' => $timedOnly ? 'time' : 'reps', 'hold_s' => in_array('time', $measures, true) && $hold !== null && $hold > 0 ? (int) min(36000, round($hold)) : null,
        'per_side' => $sides === 'each' ? 1 : 0,
        'category' => $category, 'measures' => json_encode($measures), 'load_type' => $str('load_type', LOAD_TYPES, 'external'),
        'bw_share' => $share === null ? default_bw_share((string) param('name', '')) : round(max(0, min(1.5, $share)), 2),
        'equip_list' => json_encode($equipList), 'secondary' => json_encode($secondary), 'sides' => $sides,
        'rep_lo' => $lo === null ? null : (int) max(1, min(100, $lo)), 'rep_hi' => $hi === null ? null : (int) max(1, min(100, $hi))];
    if ($data['rep_lo'] && $data['rep_hi'] && $data['rep_hi'] < $data['rep_lo']) [$data['rep_lo'], $data['rep_hi']] = [$data['rep_hi'], $data['rep_lo']];
    if ($id = (int) param('id', 0)) {
        db_update('exercises', $data, ['id' => $id, 'user_id' => $uid]);
    } else {
        $id = db_insert('exercises', $data + ['user_id' => $uid, 'archived' => 0]);
    }
    return ['exercise' => exercise_out(['id' => $id] + $data)];
}

function route_exercises_delete(int $uid, string $m) {
    db_update('exercises', ['archived' => 1], ['id' => (int) req_num('id'), 'user_id' => $uid]);
    return ['ok' => true];
}

function route_exercises_history(int $uid, string $m) {
    $id = (int) req_num('id');
    $rows = q_all('SELECT w.id AS workout_id, w.date, w.name AS workout, w.blocks, s.reps, s.weight_kg, s.rpe, s.warmup, s.position, s.duration_s, s.side, s.distance_m, s.kcal, s.height_cm, s.band, s.level, s.rounds,
            s.round_no, s.equipment, s.block
        FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
        WHERE w.user_id = ? AND s.exercise_id = ? ORDER BY w.date DESC, w.id DESC, s.position LIMIT 400', [$uid, $id]);
    $out = [];
    foreach ($rows as $r) {
        $k = $r['workout_id'];
        if (!isset($out[$k])) {
            $circ = null;
            foreach (json_decode((string) ($r['blocks'] ?? ''), true) ?: [] as $b) if (($b['label'] ?? null) === $r['block'] && !empty($b['track'])) $circ = ['label' => $b['label'], 'cid' => $b['cid'] ?? null, 'name' => $b['name'] ?? null, 'format' => $b['format'] ?? null, 'work_s' => $b['work_s'] ?? null];
            $out[$k] = ['workout_id' => (int) $k, 'date' => $r['date'], 'workout' => $r['workout'], 'circuit' => $circ, 'sets' => []];
        }
        $out[$k]['sets'][] = ['reps' => $r['reps'] === null ? null : (int) $r['reps'], 'weight_kg' => $r['weight_kg'] === null ? null : (float) $r['weight_kg'],
            'rpe' => $r['rpe'] === null ? null : (float) $r['rpe'], 'warmup' => (bool) $r['warmup'],
            'duration_s' => $r['duration_s'] === null ? null : (int) $r['duration_s'], 'side' => $r['side'] ?: null, 'block' => $r['block'] ?: null] + set_extras_out($r);
    }
    return ['history' => array_values($out)];
}

function workout_out(array $w, bool $withSets = true): array {
    $out = ['id' => (int) $w['id'], 'date' => $w['date'], 'name' => $w['name'], 'notes' => $w['notes'],
        'duration_min' => $w['duration_min'] === null ? null : (int) $w['duration_min'],
        'started_at' => isset($w['started_at']) && $w['started_at'] !== null ? (int) $w['started_at'] : null];
    $out['effort'] = isset($w['effort']) && $w['effort'] !== null ? (int) $w['effort'] : null;
    $sets = q_all('SELECT s.*, e.name AS exercise, e.kind, e.measure FROM workout_sets s JOIN exercises e ON e.id = s.exercise_id WHERE s.workout_id = ? ORDER BY s.position, s.id', [$w['id']]);
    $out['set_count'] = count(array_filter($sets, fn($s) => !$s['warmup']));
    $vol = 0;
    foreach ($sets as $s) if (!$s['warmup'] && kind_in_volume($s['kind'])) $vol += ((float) $s['weight_kg']) * ((int) $s['reps']);
    $out['volume_kg'] = round($vol);
    if ($withSets) {
        $out['sets'] = array_map(fn($s) => [
            'exercise_id' => (int) $s['exercise_id'], 'exercise' => $s['exercise'], 'position' => (int) $s['position'],
            'reps' => $s['reps'] === null ? null : (int) $s['reps'], 'weight_kg' => $s['weight_kg'] === null ? null : (float) $s['weight_kg'],
            'rpe' => $s['rpe'] === null ? null : (float) $s['rpe'], 'warmup' => (bool) $s['warmup'], 'kind' => $s['kind'] ?? 'lift',
            'duration_s' => $s['duration_s'] === null ? null : (int) $s['duration_s'], 'side' => $s['side'] ?: null,
            'measure' => ($s['measure'] ?? 'reps') === 'time' ? 'time' : 'reps', 'block' => $s['block'] ?? null,
        ] + set_extras_out($s), $sets);
        $out['blocks'] = !empty($w['blocks']) ? (json_decode($w['blocks'], true) ?: []) : [];
    } else {
        $out['exercises'] = array_values(array_unique(array_column($sets, 'exercise')));
    }
    return $out;
}

/** Set fields beyond weight, reps and time (version 10). */
function set_extras_out(array $s): array {
    $f = fn($k) => isset($s[$k]) && $s[$k] !== null ? (float) $s[$k] : null;
    return ['distance_m' => $f('distance_m'), 'kcal' => $f('kcal'), 'height_cm' => $f('height_cm'), 'band' => ($s['band'] ?? null) ?: null,
        'level' => $f('level'), 'rounds' => isset($s['rounds']) && $s['rounds'] !== null ? (int) $s['rounds'] : null,
        'round_no' => isset($s['round_no']) && $s['round_no'] !== null ? (int) $s['round_no'] : null, 'equipment' => ($s['equipment'] ?? null) ?: null];
}
function set_extras_in(array $s): array {
    $n = fn($k, $lo, $hi) => isset($s[$k]) && is_numeric($s[$k]) && $s[$k] >= $lo ? round(min($hi, (float) $s[$k]), 2) : null;
    return ['distance_m' => $n('distance_m', 0.1, 1000000), 'kcal' => $n('kcal', 0.1, 10000), 'height_cm' => $n('height_cm', 1, 400),
        'band' => isset($s['band']) && is_string($s['band']) && trim($s['band']) !== '' ? mb_substr(trim($s['band']), 0, 40) : null,
        'level' => $n('level', 0, 1000), 'rounds' => ($r = $n('rounds', 1, 1000)) === null ? null : (int) $r,
        'block' => isset($s['block']) && preg_match('/^[A-Z]{1,2}$/', (string) $s['block']) ? $s['block'] : null,
        'round_no' => isset($s['round_no']) && is_numeric($s['round_no']) && $s['round_no'] >= 1 ? (int) min(500, $s['round_no']) : null,
        'equipment' => isset($s['equipment']) && in_array($s['equipment'], EQUIPMENT_ALL, true) ? $s['equipment'] : null];
}

/**
 * A tracked circuit's own settings, shared by workout blocks and routines: a stable id across sessions,
 * its name, what each round records (reps per move, a round total, or nothing), one weight and the
 * equipment, and its moves with any per-move weight. Round totals are kept for the round-total mode.
 */
function clean_circuit($b): array {
    $kg = fn($v) => is_numeric($v) && $v >= 0 ? round(min(1000, (float) $v), 2) : null;
    $items = [];
    foreach (array_slice(is_array($b['items'] ?? null) ? $b['items'] : [], 0, 20) as $it) {
        if (!is_array($it) || !(int) ($it['exercise_id'] ?? 0)) continue;
        $items[] = array_filter(['exercise_id' => (int) $it['exercise_id'], 'name' => mb_substr((string) ($it['name'] ?? ''), 0, 80),
            'unit' => in_array($it['unit'] ?? 'reps', ['reps', 'cal', 'm', 's'], true) ? ($it['unit'] ?? 'reps') : 'reps',
            'target' => isset($it['target']) && $it['target'] !== '' ? mb_substr((string) $it['target'], 0, 20) : null, 'load_kg' => $kg($it['load_kg'] ?? null),
            'work_s' => is_numeric($it['work_s'] ?? null) && $it['work_s'] >= 1 ? (int) min(3600, round((float) $it['work_s'])) : null], fn($v) => $v !== null);
    }
    $totals = isset($b['round_totals']) && is_array($b['round_totals']) ? array_values(array_map(fn($x) => is_numeric($x) && $x >= 0 ? (int) min(100000, $x) : null, array_slice($b['round_totals'], 0, 500))) : null;
    return array_filter([
        'cid' => isset($b['cid']) && preg_match('/^[A-Za-z0-9-]{4,40}$/', (string) $b['cid']) ? $b['cid'] : null,
        'track' => in_array($b['track'] ?? null, ['per_move', 'total'], true) ? $b['track'] : null,
        'equipment' => isset($b['equipment']) && in_array($b['equipment'], EQUIPMENT_ALL, true) ? $b['equipment'] : null,
        'load_kg' => $kg($b['load_kg'] ?? null), 'same_load' => isset($b['same_load']) ? (bool) $b['same_load'] : null,
        'items' => $items ?: null, 'round_totals' => $totals ?: null,
    ], fn($v) => $v !== null);
}

/** Workout blocks: supersets, circuits and timed formats, with their settings and result. */
function clean_blocks($blocks): ?string {
    if (!is_array($blocks) || !$blocks) return null;
    $out = [];
    foreach (array_slice($blocks, 0, 26) as $b) {
        if (!is_array($b) || !preg_match('/^[A-Z]{1,2}$/', (string) ($b['label'] ?? ''))) continue;
        $n = fn($k, $hi) => isset($b[$k]) && is_numeric($b[$k]) && $b[$k] >= 0 ? (int) min($hi, round((float) $b[$k])) : null;
        $out[] = array_filter(['label' => $b['label'], 'format' => in_array($b['format'] ?? '', BLOCK_FORMATS, true) ? $b['format'] : 'straight',
            'rounds' => $n('rounds', 100), 'rest_s' => $n('rest_s', 3600), 'work_s' => $n('work_s', 3600), 'move_rest_s' => $n('move_rest_s', 3600), 'minutes' => $n('minutes', 180), 'every_s' => $n('every_s', 600),
            'cap_s' => $n('cap_s', 7200), 'target' => isset($b['target']) ? mb_substr((string) $b['target'], 0, 40) : null,
            'result_rounds' => $n('result_rounds', 1000), 'result_reps' => $n('result_reps', 10000), 'result_s' => $n('result_s', 36000),
            'hit' => isset($b['hit']) && is_array($b['hit']) ? array_values(array_map(fn($x) => (bool) $x, array_slice($b['hit'], 0, 180))) : null,
            'name' => isset($b['name']) ? mb_substr((string) $b['name'], 0, 60) : null], fn($v) => $v !== null) + clean_circuit($b);
    }
    return $out ? json_encode($out) : null;
}

/** Circuits planned in a routine: timed formats with their moves, placed before exercise number `at`. */
function clean_routine_blocks($blocks): ?array {
    if (!is_array($blocks) || !$blocks) return null;
    $out = [];
    foreach (array_slice($blocks, 0, 12) as $b) {
        if (!is_array($b) || !in_array($b['format'] ?? '', ['intervals', 'rounds', 'emom', 'amrap', 'fortime', 'stations'], true)) continue;
        $n = fn($k, $hi) => isset($b[$k]) && is_numeric($b[$k]) && $b[$k] >= 0 ? (int) min($hi, round((float) $b[$k])) : null;
        $c = clean_circuit($b);
        if (empty($c['items'])) continue;
        $out[] = array_filter(['format' => $b['format'], 'name' => isset($b['name']) ? mb_substr(trim((string) $b['name']), 0, 60) : null,
            'rounds' => $n('rounds', 100), 'work_s' => $n('work_s', 3600), 'rest_s' => $n('rest_s', 3600), 'move_rest_s' => $n('move_rest_s', 3600), 'minutes' => $n('minutes', 180),
            'every_s' => $n('every_s', 600), 'cap_s' => $n('cap_s', 7200), 'at' => $n('at', 100) ?? 0], fn($v) => $v !== null)
            + ['cid' => $c['cid'] ?? bin2hex(random_bytes(6))] + $c;
    }
    return $out ?: null;
}

function route_workouts(int $uid, string $m) {
    $from = valid_date((string) param('from', date('Y-m-d', strtotime('-60 days'))));
    $to = valid_date((string) param('to', today()));
    $rows = q_all('SELECT * FROM workouts WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC LIMIT 200', [$uid, $from, $to]);
    $whoop = whoop_enabled() ? q_all('SELECT * FROM whoop_workouts WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY start_at DESC', [$uid, $from, $to]) : [];
    return [
        'workouts' => array_map(fn($w) => workout_out($w, false), $rows),
        'whoop' => array_map(fn($w) => ['id' => $w['whoop_id'], 'date' => $w['date'], 'sport' => $w['sport'], 'start_at' => $w['start_at'], 'end_at' => $w['end_at'],
            'strain' => $w['strain'] === null ? null : (float) $w['strain'], 'kcal' => $w['kcal'] === null ? null : (float) $w['kcal'],
            'avg_hr' => $w['avg_hr'] === null ? null : (int) $w['avg_hr'], 'max_hr' => $w['max_hr'] === null ? null : (int) $w['max_hr'],
            'distance_m' => $w['distance_m'] === null ? null : (float) $w['distance_m'], 'strength' => whoop_is_strength($w['sport'])], $whoop),
    ];
}

function route_workouts_get(int $uid, string $m) {
    $w = q_one('SELECT * FROM workouts WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    if (!$w) fail(404, 'Workout not found');
    return ['workout' => workout_out($w)];
}

function route_workouts_save(int $uid, string $m) {
    $data = [
        'date' => req_date(), 'name' => req_str('name', 120),
        'notes' => param('notes') ? mb_substr((string) param('notes'), 0, 4000) : null,
        'duration_min' => ($d = opt_num('duration_min')) === null ? null : (int) $d,
        'effort' => ($e = opt_num('effort')) === null ? null : (int) max(1, min(10, round($e))),
    ];
    $data['blocks'] = clean_blocks(param('blocks'));
    // When it started: from the logger, or for one entered afterwards, an hour before it was saved.
    $start = opt_num('started_at');
    if ($start !== null && $start > 946684800 && $start < time() + 86400) $data['started_at'] = (int) $start;
    elseif (!param('id')) $data['started_at'] = time() - (($data['duration_min'] ?? 60) * 60);
    $pdo = db();
    $pdo->beginTransaction();
    try {
        if ($id = (int) param('id', 0)) {
            if (!q_one('SELECT id FROM workouts WHERE id = ? AND user_id = ?', [$id, $uid])) fail(404, 'Workout not found');
            db_update('workouts', $data, ['id' => $id]);
            q('DELETE FROM workout_sets WHERE workout_id = ?', [$id]);
        } else {
            $id = db_insert('workouts', $data + ['user_id' => $uid, 'created_at' => time()]);
        }
        $owned = array_flip(array_map('intval', array_column(q_all('SELECT id FROM exercises WHERE user_id = ?', [$uid]), 'id')));
        foreach ((array) param('sets', []) as $i => $s) {
            $ex = (int) ($s['exercise_id'] ?? 0);
            if (!isset($owned[$ex])) continue;
            db_insert('workout_sets', [
                'workout_id' => $id, 'exercise_id' => $ex, 'position' => (int) ($s['position'] ?? $i),
                'reps' => isset($s['reps']) && $s['reps'] !== '' ? (int) $s['reps'] : null,
                'weight_kg' => isset($s['weight_kg']) && $s['weight_kg'] !== '' ? (float) $s['weight_kg'] : null,
                'rpe' => isset($s['rpe']) && $s['rpe'] !== '' && is_numeric($s['rpe']) ? max(1, min(10, round((float) $s['rpe'], 1))) : null,
                'warmup' => !empty($s['warmup']) ? 1 : 0,
                'duration_s' => isset($s['duration_s']) && is_numeric($s['duration_s']) && $s['duration_s'] > 0 ? (int) min(36000, round((float) $s['duration_s'])) : null,
                'side' => in_array($s['side'] ?? null, ['L', 'R'], true) ? $s['side'] : null,
            ] + set_extras_in($s));
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return ['workout' => workout_out(q_one('SELECT * FROM workouts WHERE id = ?', [$id]))];
}

function route_workouts_delete(int $uid, string $m) {
    $id = (int) req_num('id');
    if (q_one('SELECT id FROM workouts WHERE id = ? AND user_id = ?', [$id, $uid])) {
        q('DELETE FROM workout_sets WHERE workout_id = ?', [$id]);
        q('DELETE FROM workouts WHERE id = ?', [$id]);
    }
    return ['ok' => true];
}

function route_routines(int $uid, string $m) {
    $rows = q_all('SELECT * FROM routines WHERE user_id = ? ORDER BY name', [$uid]);
    return ['routines' => array_map(fn($r) => routine_out($r), $rows)];
}

function routine_out(array $r): array {
    $ids = json_decode($r['exercise_ids'], true) ?: [];
    $plan = json_decode($r['plan'] ?? 'null', true);
    return ['id' => (int) $r['id'], 'name' => $r['name'], 'exercise_ids' => $ids, 'plan' => is_array($plan) && count($plan) === count($ids) ? $plan : null,
        'blocks' => !empty($r['blocks']) ? (json_decode($r['blocks'], true) ?: []) : []];
}

/** Planned sets for each exercise in a routine, in the same order: [{sets: [{weight_kg, reps, warmup, duration_s?}]}]. */
function clean_plan($plan, int $n): ?array {
    if (!is_array($plan)) return null;
    $out = [];
    for ($i = 0; $i < $n; $i++) {
        $sets = [];
        foreach (array_slice((array) ($plan[$i]['sets'] ?? []), 0, 20) as $s) {
            if (!is_array($s)) continue;
            $w = isset($s['weight_kg']) && is_numeric($s['weight_kg']) ? round(max(0, min(1000, (float) $s['weight_kg'])), 2) : null;
            $r = isset($s['reps']) && is_numeric($s['reps']) ? (int) max(0, min(1000, (int) $s['reps'])) : null;
            $sec = isset($s['duration_s']) && is_numeric($s['duration_s']) && $s['duration_s'] > 0 ? (int) min(36000, round((float) $s['duration_s'])) : null;
            $sets[] = ['weight_kg' => $w, 'reps' => $r, 'warmup' => !empty($s['warmup'])] + ($sec ? ['duration_s' => $sec] : []);
        }
        // Time per set: as many reps as possible in `work_s`, with `rest_s` between sets.
        $t = $plan[$i]['timer'] ?? null;
        $sec = fn($k, $lo) => is_numeric($t[$k] ?? null) ? (int) max($lo, min(3600, round((float) $t[$k]))) : $lo;
        $out[] = ['sets' => $sets] + (is_array($t) && is_numeric($t['work_s'] ?? null) ? ['timer' => ['work_s' => $sec('work_s', 5), 'rest_s' => $sec('rest_s', 0)]] : []);
    }
    return $out;
}

function route_routines_save(int $uid, string $m) {
    $ids = array_values(array_map('intval', (array) param('exercise_ids', [])));
    $plan = clean_plan(param('plan'), count($ids));
    $blocks = clean_routine_blocks(param('blocks'));
    $data = ['name' => req_str('name', 120), 'exercise_ids' => json_encode($ids), 'plan' => $plan === null ? null : json_encode($plan), 'blocks' => $blocks === null ? null : json_encode($blocks)];
    if ($id = (int) param('id', 0)) db_update('routines', $data, ['id' => $id, 'user_id' => $uid]);
    else $id = db_insert('routines', $data + ['user_id' => $uid]);
    return ['routine' => routine_out(['id' => $id] + $data)];
}

function route_routines_delete(int $uid, string $m) {
    q('DELETE FROM routines WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    return ['ok' => true];
}

/* ---------- summary, check-ins ---------- */

/** Everything the expenditure engine and dashboard need, one row per day. */
function route_summary(int $uid, string $m) {
    $to = valid_date((string) param('to', today()));
    $from = valid_date((string) param('from', date('Y-m-d', strtotime("$to -120 days"))));
    $days = [];
    $cur = new DateTime($from);
    $end = new DateTime($to);
    while ($cur <= $end) { $days[$cur->format('Y-m-d')] = ['date' => $cur->format('Y-m-d'), 'entries' => 0, 'kcal' => 0, 'protein' => 0, 'carbs' => 0, 'fat' => 0, 'fiber' => 0, 'status' => 'auto', 'weight_kg' => null, 'whoop' => null, 'ah' => null]; $cur->modify('+1 day'); }

    foreach (q_all('SELECT date, COUNT(*) n, SUM(kcal) kcal, SUM(protein) p, SUM(carbs) c, SUM(fat) f, SUM(fiber) fi FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date', [$uid, $from, $to]) as $r) {
        if (!isset($days[$r['date']])) continue;
        $days[$r['date']] = array_merge($days[$r['date']], ['entries' => (int) $r['n'], 'kcal' => round((float) $r['kcal']), 'protein' => round((float) $r['p']), 'carbs' => round((float) $r['c']), 'fat' => round((float) $r['f']), 'fiber' => round((float) $r['fi'])]);
    }
    foreach (q_all('SELECT date, status FROM days WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $from, $to]) as $r) {
        if (isset($days[$r['date']])) $days[$r['date']]['status'] = $r['status'];
    }
    foreach (q_all('SELECT date, weight_kg FROM weights WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $from, $to]) as $r) {
        if (isset($days[$r['date']])) $days[$r['date']]['weight_kg'] = (float) $r['weight_kg'];
    }
    foreach (health_daily_between($uid, $from, $to) as $d => $r) if (isset($days[$d])) { unset($r['date']); $days[$d]['ah'] = $r; }
    foreach (whoop_enabled() ? q_all('SELECT * FROM whoop_daily WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $from, $to]) : [] as $r) {
        $d = $r['date'];
        if (!isset($days[$d])) continue;
        $w = [];
        foreach ($r as $k => $v) {
            if (in_array($k, ['id', 'user_id', 'date', 'cycle_id'], true)) continue;
            $w[$k] = $v === null ? null : (float) $v;
        }
        $days[$d]['whoop'] = $w;
    }

    $first = q_val('SELECT MIN(date) FROM weights WHERE user_id = ?', [$uid]);
    // Lifting days, for different targets on lifting and rest days: scheduled strength sessions, plus days a workout was logged.
    $liftTo = date('Y-m-d', strtotime("$to 12:00 +21 days"));
    $lift = [];
    foreach (schedule_occurrences(schedule_rows($uid), $from, $liftTo) as $o) if ($o['kind'] === 'strength') $lift[$o['date']] = true;
    foreach (q_all('SELECT DISTINCT date FROM workouts WHERE user_id = ? AND date BETWEEN ? AND ?', [$uid, $from, $to]) as $r) $lift[$r['date']] = true;
    ksort($lift);
    return [
        'lift_days' => array_keys($lift),
        'fasting' => function_exists('fasting_brief') ? fasting_brief($uid) : null,
        'celebrate' => function_exists('fasting_goal_news') ? fasting_goal_news($uid) : [],
        'from' => $from, 'to' => $to,
        'days' => array_values($days),
        'first_weight_date' => $first,
        'settings' => get_settings($uid),
        // About you fields never saved (the defaults stand in for them), so the app can say its starting estimate is guessing.
        'about_missing' => array_values(array_diff(['sex', 'birth_year', 'height_cm', 'activity'], array_keys(json_decode((string) q_val('SELECT settings FROM users WHERE id = ?', [$uid]), true) ?: []))),
        'checkins' => route_checkins($uid, 'GET')['checkins'],
        'whoop' => whoop_status($uid),
        'apple_health' => ['enabled' => apple_health_enabled()],
        'health_sync_at' => apple_health_enabled() ? health_sync_last($uid) : null,
    ];
}

function route_checkins(int $uid, string $m) {
    $rows = q_all('SELECT * FROM checkins WHERE user_id = ? ORDER BY date DESC LIMIT 104', [$uid]);
    return ['checkins' => array_map(fn($r) => [
        'id' => (int) $r['id'], 'date' => $r['date'], 'expenditure' => (float) $r['expenditure'],
        'trend_kg' => $r['trend_kg'] === null ? null : (float) $r['trend_kg'],
        'kcal' => (int) $r['kcal'], 'protein' => (int) $r['protein'], 'carbs' => (int) $r['carbs'], 'fat' => (int) $r['fat'],
        'detail' => json_decode($r['detail'] ?? 'null', true),
    ], $rows)];
}

function route_checkins_save(int $uid, string $m) {
    $data = [
        'expenditure' => req_num('expenditure'),
        'trend_kg' => opt_num('trend_kg'),
        'kcal' => (int) round(req_num('kcal')), 'protein' => (int) round(req_num('protein')),
        'carbs' => (int) round(req_num('carbs')), 'fat' => (int) round(req_num('fat')),
        'detail' => json_encode(param('detail')),
    ];
    if ($data['kcal'] < 800 || $data['kcal'] > 8000) fail(400, 'Calorie target out of range');
    db_upsert('checkins', ['user_id' => $uid, 'date' => req_date()], $data);
    return route_checkins($uid, 'GET');
}

function route_checkins_delete(int $uid, string $m) {
    q('DELETE FROM checkins WHERE id = ? AND user_id = ?', [(int) req_num('id'), $uid]);
    return ['ok' => true];
}

/* ---------- WHOOP ---------- */

function route_whoop_status(int $uid, string $m) { return whoop_status($uid); }

function route_whoop_sync(int $uid, string $m) {
    $days = param('days');
    return whoop_sync($uid, $days === null ? null : max(1, (int) $days));
}

function route_whoop_disconnect(int $uid, string $m) {
    $row = q_one('SELECT * FROM whoop_tokens WHERE user_id = ?', [$uid]);
    if ($row) {
        try { http_request('DELETE', WHOOP_API . '/v2/user/access', ['Authorization' => 'Bearer ' . whoop_access_token($uid)]); } catch (Throwable $e) {}
        q('DELETE FROM whoop_tokens WHERE user_id = ?', [$uid]);
    }
    // Disconnecting also deletes everything synced from WHOOP.
    q('DELETE FROM whoop_daily WHERE user_id = ?', [$uid]);
    q('DELETE FROM whoop_workouts WHERE user_id = ?', [$uid]);
    return ['ok' => true];
}

function route_whoop_connect(): void {
    $uid = current_user_id();
    if (!$uid) { header('Location: ' . base_url() . '/#/login'); return; }
    header('Location: ' . whoop_authorize_url());
}

function route_whoop_callback(): void {
    $back = base_url() . '/#/settings';
    try {
        $uid = require_user();
        if (!empty($_GET['error'])) fail(400, 'WHOOP access was not granted');
        whoop_handle_callback($uid, (string) ($_GET['code'] ?? ''), (string) ($_GET['state'] ?? ''));
        try { whoop_sync($uid); } catch (Throwable $e) { error_log('[farrell-fitness] first WHOOP sync: ' . $e->getMessage()); }
        header("Location: $back?whoop=connected");
    } catch (Throwable $e) {
        header("Location: $back?whoop_error=" . rawurlencode($e->getMessage()));
    }
}

function cron_key_check(): void {
    $secret = (string) (config()['cron_secret'] ?? '');
    if (strlen($secret) < 16 || str_starts_with($secret, 'CHANGE_ME') || !hash_equals($secret, (string) ($_GET['key'] ?? ''))) fail(403, 'Bad cron key');
}

function route_cron_whoop(): array {
    cron_key_check();
    return run_whoop_cron();
}

/* ---------- export ---------- */

function route_export(int $uid, string $m) {
    $t = fn($sql) => q_all($sql, [$uid]);
    return [
        'exported_at' => date('c'),
        'settings' => get_settings($uid),
        'diary' => $t('SELECT date, meal, name, brand, grams, quantity, portion_label, kcal, protein, carbs, fat, fiber, micros FROM diary_entries WHERE user_id = ? ORDER BY date, id'),
        'days' => $t('SELECT date, status, note FROM days WHERE user_id = ? ORDER BY date'),
        'weights' => $t('SELECT date, weight_kg, body_fat, source FROM weights WHERE user_id = ? ORDER BY date'),
        'foods' => $t('SELECT source, source_id, name, brand, barcode, kcal, protein, carbs, fat, fiber, sugar, sodium, micros, portions, recipe FROM foods WHERE user_id = ? AND archived = 0'),
        'exercises' => $t('SELECT id, name, muscle, equipment, kind, measure, hold_s, per_side FROM exercises WHERE user_id = ?'),
        'routines' => array_map('routine_out', $t('SELECT * FROM routines WHERE user_id = ? ORDER BY name')),
        'workouts' => array_map(fn($w) => workout_out($w), $t('SELECT * FROM workouts WHERE user_id = ? ORDER BY date')),
        'checkins' => $t('SELECT date, expenditure, trend_kg, kcal, protein, carbs, fat FROM checkins WHERE user_id = ? ORDER BY date'),
        'whoop_daily' => $t('SELECT * FROM whoop_daily WHERE user_id = ? ORDER BY date'),
        'whoop_workouts' => $t('SELECT * FROM whoop_workouts WHERE user_id = ? ORDER BY date'),
        'meal_plans' => array_map('plan_out', $t('SELECT * FROM meal_plans WHERE user_id = ? ORDER BY position, id')),
        'cardio' => $t('SELECT date, start_time, activity, setting, duration_s, distance_m, avg_hr, max_hr, elevation_m, incline_pct, laps, lap_m, lap_times, resistance, cadence, watts, effort, kcal, reps, notes, whoop_id FROM cardio WHERE user_id = ? ORDER BY date'),
        'medications_and_supplements' => array_map(fn($r) => array_intersect_key(health_item_out($r), array_flip(['id', 'name', 'dose', 'kind', 'frequency', 'schedule', 'supply', 'active', 'remind', 'refill_remind'])),
            $t('SELECT * FROM health_items WHERE user_id = ? ORDER BY position, id')),
        'doses_taken' => $t('SELECT item_id, date, slot, taken_at FROM med_doses WHERE user_id = ? ORDER BY date, item_id, slot'),
        'progress_photos' => array_map('photo_out', $t('SELECT * FROM progress_photos WHERE user_id = ? ORDER BY date, pose')),
        'lab_results' => $t('SELECT date, marker, value, unit, ref_low, ref_high, note FROM labs WHERE user_id = ? ORDER BY date, marker'),
        'blood_sugar' => $t('SELECT date, time, mg_dl, context, note FROM glucose WHERE user_id = ? ORDER BY date, time'),
        'measurements' => $t('SELECT date, kind, value, value2, note FROM measurements WHERE user_id = ? ORDER BY date'),
        'habits' => $t('SELECT id, name, slot, kind, target, active FROM habits WHERE user_id = ? ORDER BY position, id'),
        'habit_logs' => $t('SELECT habit_id, date, done, value FROM habit_logs WHERE user_id = ? ORDER BY date'),
        'journal' => array_map('journal_out', $t('SELECT * FROM journal WHERE user_id = ? ORDER BY date')),
        'stretches' => array_map('stretch_out', $t('SELECT * FROM stretches WHERE user_id = ? AND archived = 0 ORDER BY name')),
        'stretch_routines' => $t('SELECT name, items, attach FROM stretch_routines WHERE user_id = ? ORDER BY position, id'),
        'stretch_sessions' => array_map('stretch_session_out', $t('SELECT * FROM stretch_sessions WHERE user_id = ? ORDER BY date')),
        'workout_schedule' => schedule_rows($uid),
        'training_blocks' => $t('SELECT name, start_date, weeks, deload, deload_style, add_pct, add_sets, max_sets, routine_ids, deload_from, ended_on FROM training_blocks WHERE user_id = ? ORDER BY start_date'),
        'goals_and_challenges' => $t('SELECT kind, metric, ref, name, unit, start_value, target, threshold, per_week, start_date, end_date, status, finished_on FROM goals WHERE user_id = ? ORDER BY id'),
        'challenge_weeks' => $t('SELECT week, met, total, needed, detail FROM game_weeks WHERE user_id = ? ORDER BY week'),
        'milestones' => $t('SELECT mkey, date, detail FROM milestones WHERE user_id = ? ORDER BY date'),
    ];
}
