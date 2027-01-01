<?php
// End-to-end API checks: starts PHP's built-in server on a throwaway SQLite database,
// signs in, and exercises the routes over HTTP.
//   php tests/api_test.php
if (PHP_SAPI !== 'cli') exit;
require __DIR__ . '/../api/lib/db.php';
require __DIR__ . '/../api/lib/util.php';
require __DIR__ . '/../api/lib/seed.php';

$fails = 0;
function check($cond, $msg) { global $fails; echo ($cond ? 'PASS ' : 'FAIL ') . $msg . "\n"; if (!$cond) $fails++; }

$tmp = sys_get_temp_dir() . '/ff_api_' . getmypid();
// FF_TEST_MYSQL="host;db;user;pass" runs the same checks against MySQL/MariaDB (the database is emptied first).
$my = getenv('FF_TEST_MYSQL') ? explode(';', getenv('FF_TEST_MYSQL')) : null;
$dbCfg = $my ? ['driver' => 'mysql', 'host' => $my[0], 'name' => $my[1], 'user' => $my[2], 'pass' => $my[3] ?? ''] : ['driver' => 'sqlite', 'sqlite_path' => "$tmp.sqlite"];
$cfg = ['db' => $dbCfg, 'data_dir' => "$tmp-data", 'base_url' => 'http://127.0.0.1:8099', 'timezone' => 'America/New_York',
    'usda_api_key' => 'TEST', 'whoop' => ['enabled' => true, 'client_id' => '', 'client_secret' => ''], 'apple_health' => ['enabled' => false], 'cron_secret' => str_repeat('x', 32)];
file_put_contents("$tmp.php", '<?php return ' . var_export($cfg, true) . ';');
putenv("FF_CONFIG=$tmp.php");

// An "old" database: the first release's tables only, so the migration path runs on first request.
config();
if ($my) { db()->exec('SET FOREIGN_KEY_CHECKS = 0'); foreach (db()->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN) as $t) db()->exec("DROP TABLE `$t`"); }
$old = array_filter(schema_sql($my ? 'mysql' : 'sqlite'), fn($s) => !preg_match('/\b(meta|meal_plans|cardio|health_items|health_doses|labs|glucose|measurements|habits|habit_logs|journal|rest_alarms)\b/', $s));
foreach ($old as $s) { try { db()->exec($s); } catch (PDOException $e) { if (!str_contains($e->getMessage(), 'Duplicate')) throw $e; } }
db_insert('users', ['username' => 'tim', 'password_hash' => password_hash('testpass1234', PASSWORD_DEFAULT), 'settings' => null, 'created_at' => time()]);
seed_exercises(1);
$today = date('Y-m-d');
$yday = date('Y-m-d', strtotime('-1 day'));
db_insert('whoop_daily', ['user_id' => 1, 'date' => $today, 'recovery' => 70, 'sleep_hours' => 7.5]);
db_insert('whoop_workouts', ['user_id' => 1, 'whoop_id' => 'w-run-1', 'date' => $yday, 'sport' => 'Running', 'start_at' => "{$yday}T11:00:00.000Z", 'end_at' => "{$yday}T11:40:00.000Z", 'strain' => 12.1, 'kcal' => 480, 'avg_hr' => 150, 'max_hr' => 172]);
db_insert('whoop_workouts', ['user_id' => 1, 'whoop_id' => 'w-lift-1', 'date' => $yday, 'sport' => 'Weightlifting', 'start_at' => "{$yday}T20:00:00.000Z", 'end_at' => "{$yday}T21:00:00.000Z", 'strain' => 9.0]);

$port = 8099;
$proc = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, ['FF_CONFIG' => "$tmp.php"] + getenv());
register_shutdown_function(function () use ($proc, $tmp) {
    proc_terminate($proc);
    foreach (glob("$tmp.*") as $f) @unlink($f);
    if (is_dir("$tmp-data")) exec('rm -rf ' . escapeshellarg("$tmp-data"));
});
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);

$jar = "$tmp.cookies";
function api(string $route, ?array $body = null, array $query = [], array $opts = []) {
    global $port, $jar;
    $ch = curl_init("http://127.0.0.1:$port/api/?" . http_build_query(['r' => $route] + $query));
    $headers = $opts['headers'] ?? ['X-FF-Request: 1', 'Content-Type: application/json'];
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers]);
    $j = $opts['jar'] ?? $jar;
    if (empty($opts['anonymous'])) curl_setopt_array($ch, [CURLOPT_COOKIEJAR => $j, CURLOPT_COOKIEFILE => $j]);
    if ($body !== null) { curl_setopt($ch, CURLOPT_POST, true); curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body)); }
    $res = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $type = curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    curl_close($ch);
    if (!empty($opts['raw'])) return [$status, $res, $type];
    return [$status, json_decode((string) $res, true)];
}

[$st] = api('auth/login', ['username' => 'tim', 'password' => 'testpass1234']);
check($st === 200, 'sign in');

/* migration */
[$st, $r] = api('summary', null, ['from' => $yday, 'to' => $today]);
check($st === 200 && array_key_exists('step_count', $r['days'][1]['whoop'] ?? []), 'old database migrated: whoop_daily has step_count');
check((int) q_val("SELECT v FROM meta WHERE k = 'schema_version'") === SCHEMA_VERSION, 'schema version recorded');

/* meal plans */
[$st, $r] = api('plans/save', ['name' => 'Training day']);
$pid = $r['plan']['id'] ?? 0;
check($st === 200 && $pid > 0, 'create plan');
[$st, $r] = api('plans/add', ['plan_id' => $pid, 'meal' => 'Breakfast', 'food' => ['source' => 'custom', 'name' => 'Oats', 'kcal' => 380, 'protein' => 13, 'carbs' => 67, 'fat' => 7], 'grams' => 50]);
check($st === 200 && abs($r['plan']['items'][0]['kcal'] - 190) < 0.1, 'add food to plan: macros scaled to amount');
[$st, $r] = api('plans/add', ['plan_id' => $pid, 'meal' => 'Lunch', 'quick' => ['name' => 'Burrito', 'protein' => 40, 'carbs' => 80, 'fat' => 20]]);
check($st === 200 && count($r['plan']['items']) === 2 && $r['plan']['items'][1]['kcal'] == 660, 'quick add to plan: calories from macros');
$items = $r['plan']['items']; $items[0]['meal'] = 'Snacks';
[$st, $r] = api('plans/save', ['id' => $pid, 'items' => $items]);
check($st === 200 && $r['plan']['items'][0]['meal'] === 'Snacks', 'edit plan items');
[$st, $r] = api('diary', null, ['date' => $today]);
check(count($r['entries']) === 0, 'planning does not touch the food log');
[$st, $r] = api('plans/log', ['id' => $pid, 'date' => $today]);
[, $d] = api('diary', null, ['date' => $today]);
check($st === 200 && $r['logged'] === 2 && count($d['entries']) === 2, 'log plan to a day');
[$st, $r] = api('plans/duplicate', ['id' => $pid]);
check($st === 200 && count($r['plan']['items']) === 2, 'duplicate plan');
api('plans/delete', ['id' => $r['plan']['id']]);
[, $r] = api('plans');
check(count($r['plans']) === 1, 'delete plan');

/* cardio */
[, $r] = api('cardio', null, ['from' => date('Y-m-d', strtotime('-7 days'))]);
$wh = array_values(array_filter($r['sessions'], fn($s) => $s['source'] === 'whoop'));
check(count($wh) === 1 && $wh[0]['activity'] === 'Run' && $wh[0]['duration_s'] === 2400, 'WHOOP run listed as cardio, lifting left out');
[$st, $r] = api('cardio/save', ['date' => $yday, 'activity' => 'Run', 'distance_m' => 8046.72, 'whoop_id' => 'w-run-1']);
check($st === 200 && $r['session']['strain'] == 12.1 && $r['session']['duration_s'] === 2400 && $r['session']['distance_m'] == 8046.72, 'linking a WHOOP run merges your distance with its time and strain');
[, $r] = api('cardio', null, ['from' => date('Y-m-d', strtotime('-7 days'))]);
check(count($r['sessions']) === 1 && $r['sessions'][0]['source'] === 'logged', 'linked WHOOP workout appears once');
[$st, $r] = api('cardio/save', ['date' => $today, 'activity' => 'Jump rope', 'duration_s' => 600, 'reps' => 1200]);
$jr = $r['session']['id'] ?? 0;
check($st === 200 && $jr > 0, 'log jump rope by hand');
[$st] = api('cardio/save', ['date' => $today, 'activity' => 'Walk']);
check($st === 400, 'cardio needs a time or distance');

/* strength + stats */
$ex = api('exercises')[1]['exercises'];
$bench = array_values(array_filter($ex, fn($e) => $e['name'] === 'Bench press'))[0]['id'];
api('workouts/save', ['date' => $yday, 'name' => 'Upper A', 'sets' => [['exercise_id' => $bench, 'reps' => 5, 'weight_kg' => 100], ['exercise_id' => $bench, 'reps' => 8, 'weight_kg' => 60, 'warmup' => true]]]);
api('workouts/save', ['date' => $today, 'name' => 'Upper A', 'sets' => [['exercise_id' => $bench, 'reps' => 6, 'weight_kg' => 100]]]);
[$st, $r] = api('training/stats');
$b = array_values(array_filter($r['exercises'], fn($e) => $e['exercise_id'] === $bench))[0] ?? null;
check($st === 200 && $r['strength']['workouts'] === 2 && $r['strength']['volume_kg'] == 1100, 'strength totals skip warm-ups');
check($b && abs($b['best_e1rm_kg'] - 120) < 0.01 && $b['best_e1rm_date'] === $today, 'best e1RM record with date');
$run = array_values(array_filter($r['cardio_records'], fn($a) => $a['activity'] === 'Run'))[0] ?? null;
check($run && $run['longest_distance']['distance_m'] == 8046.72 && abs($run['best_pace']['sec_per_km'] - 298.3) < 0.5, 'run records: longest distance and best pace');
check($r['cardio']['distance_m'] == 8047 && $r['cardio']['sessions'] === 2, 'cardio totals');
check(count($r['weeks']) >= 12, 'weekly series for charts');
api('cardio/delete', ['id' => $jr]);

/* stage 4: exercise type and equipment, planned sets, effort, where cardio was done */
$plank = array_values(array_filter($ex, fn($e) => $e['name'] === 'Plank'))[0] ?? null;
check($plank && $plank['kind'] === 'core' && $plank['equipment'] === 'Bodyweight', 'seeded core exercises have the core type');
check(($b2 = array_values(array_filter(api('exercises')[1]['exercises'], fn($e) => $e['id'] === $bench))[0] ?? null) && $b2['last']['weight_kg'] == 100 && $b2['last']['reps'] === 6 && $b2['last']['date'] === $today, 'exercise list carries the last top set');
[$st, $r] = api('exercises/save', ['name' => 'KB swing', 'muscle' => 'Glutes', 'equipment' => 'kettle bell', 'kind' => 'plyo']);
$swing = $r['exercise']['id'] ?? 0;
check($st === 200 && $r['exercise']['equipment'] === 'Kettlebell' && $r['exercise']['kind'] === 'plyo', 'equipment mapped onto the list, type saved');
[, $r] = api('exercises/save', ['id' => $swing, 'name' => 'KB swing', 'equipment' => 'gizmo', 'kind' => 'wizardry']);
check($r['exercise']['equipment'] === 'Other' && $r['exercise']['kind'] === 'lift', 'unknown equipment is Other, unknown type is lift');
api('exercises/save', ['id' => $swing, 'name' => 'KB swing', 'equipment' => 'Kettlebell', 'kind' => 'plyo']);
[$st, $r] = api('workouts/save', ['date' => $today, 'name' => 'Mixed', 'effort' => 14, 'sets' => [
    ['exercise_id' => $bench, 'reps' => 5, 'weight_kg' => 100, 'rpe' => 8.5], ['exercise_id' => $swing, 'reps' => 20, 'weight_kg' => 24, 'rpe' => 0],
    ['exercise_id' => $plank['id'], 'reps' => 1, 'weight_kg' => 20]]]);
$mixed = $r['workout']['id'] ?? 0;
check($st === 200 && $r['workout']['volume_kg'] == 500 && $r['workout']['set_count'] === 3, 'lifting volume leaves out plyometric and core sets');
check($r['workout']['effort'] === 10 && $r['workout']['sets'][0]['rpe'] == 8.5 && $r['workout']['sets'][1]['rpe'] == 1, 'session effort and set effort kept between 1 and 10');
[, $r] = api('report/week', null, ['date' => $today]);
check(($r['training']['volume_kg'] ?? $r['this']['volume_kg'] ?? null) !== null, 'weekly report still adds up training');
api('workouts/delete', ['id' => $mixed]);
[$st, $r] = api('routines/save', ['name' => 'Plan test', 'exercise_ids' => [$bench, $swing], 'plan' => [
    ['sets' => [['weight_kg' => 20.4, 'reps' => 10, 'warmup' => true], ['weight_kg' => 100, 'reps' => 5], ['weight_kg' => 'x', 'reps' => 5]]], ['sets' => []]]]);
$pr = $r['routine'] ?? null;
check($st === 200 && count($pr['plan']) === 2 && $pr['plan'][0]['sets'][0]['warmup'] === true && $pr['plan'][0]['sets'][2]['weight_kg'] === null && $pr['plan'][1]['sets'] === [], 'routine keeps planned sets and warm-ups');
[, $r] = api('routines');
check(count(array_filter($r['routines'], fn($x) => $x['plan'] !== null)) === 1, 'routines without a plan have none');
api('routines/delete', ['id' => $pr['id']]);

/* stage 4: exercises tracked by time */
check($plank['measure'] === 'time' && $plank['hold_s'] === 45 && $plank['per_side'] === false, 'seeded plank is held for time');
$sideP = array_values(array_filter($ex, fn($e) => $e['name'] === 'Side plank'))[0] ?? null;
seed_exercises(9999); // a new account, seeded on the current schema
$fresh = q_all('SELECT name, kind, measure, hold_s, per_side FROM exercises WHERE user_id = 9999 AND name IN (?, ?)', ['Side plank', 'Farmer carry']);
$fresh = array_column($fresh, null, 'name');
check((int) ($fresh['Side plank']['per_side'] ?? 0) === 1 && ($fresh['Farmer carry']['kind'] ?? '') === 'carry' && ($fresh['Farmer carry']['measure'] ?? '') === 'time', 'new accounts: side plank is each side, farmer carry is a timed carry');
q('DELETE FROM exercises WHERE user_id = 9999'); q('DELETE FROM routines WHERE user_id = 9999');
q("UPDATE exercises SET per_side = 1 WHERE id = ?", [$sideP['id']]);
[$st, $r] = api('exercises/save', ['name' => 'Wall sit', 'kind' => 'core', 'measure' => 'time', 'hold_s' => 60.4, 'per_side' => 1]);
$wall = $r['exercise']['id'] ?? 0;
check($st === 200 && $r['exercise']['measure'] === 'time' && $r['exercise']['hold_s'] === 60 && $r['exercise']['per_side'] === true, 'save a timed exercise with a usual hold');
[, $r] = api('exercises/save', ['id' => $wall, 'name' => 'Wall sit', 'measure' => 'minutes', 'hold_s' => 60, 'per_side' => 1]);
check($r['exercise']['measure'] === 'reps' && $r['exercise']['hold_s'] === null && $r['exercise']['sides'] === 'each', 'unknown measure is reps and drops the hold; each side is kept (reps can be one side at a time)');
api('exercises/delete', ['id' => $wall]);
$ago = date('Y-m-d', strtotime("$today -10 days"));
api('workouts/save', ['date' => $ago, 'name' => 'Core', 'sets' => [['exercise_id' => $plank['id'], 'duration_s' => 50]]]);
[$st, $r] = api('workouts/save', ['date' => $today, 'name' => 'Core', 'sets' => [
    ['exercise_id' => $plank['id'], 'duration_s' => 90], ['exercise_id' => $plank['id'], 'duration_s' => 40, 'weight_kg' => 20.41],
    ['exercise_id' => $sideP['id'], 'duration_s' => 30, 'side' => 'L'], ['exercise_id' => $sideP['id'], 'duration_s' => 28.6, 'side' => 'R'],
    ['exercise_id' => $sideP['id'], 'duration_s' => -5, 'side' => 'X'], ['exercise_id' => $bench, 'reps' => 5, 'weight_kg' => 100]]]);
$core = $r['workout']['id'] ?? 0;
$cs = $r['workout']['sets'] ?? [];
check($st === 200 && $cs[0]['duration_s'] === 90 && $cs[0]['measure'] === 'time' && $cs[1]['weight_kg'] == 20.41 && $cs[3]['duration_s'] === 29 && $cs[3]['side'] === 'R', 'timed sets keep their time, added weight and side');
check($cs[4]['duration_s'] === null && $cs[4]['side'] === null && $r['workout']['volume_kg'] == 500, 'bad times and sides are dropped, holds add no volume');
[, $r] = api('exercises/history', null, ['id' => $plank['id']]);
check($r['history'][0]['sets'][0]['duration_s'] === 90 && $r['history'][0]['sets'][1]['weight_kg'] == 20.41, 'exercise history has hold times and added weight');
$pl = array_values(array_filter(api('exercises')[1]['exercises'], fn($e) => $e['id'] === $plank['id']))[0];
check($pl['last']['duration_s'] === 40 && $pl['last']['weight_kg'] == 20.41, 'exercise list carries the last session, heaviest hold first');
[, $r] = api('training/stats');
$ps = array_values(array_filter($r['exercises'], fn($e) => $e['exercise_id'] === $plank['id']))[0] ?? null;
check($ps && $ps['best_hold_s'] === 90 && $ps['heaviest_hold_kg'] == 20.41 && $ps['heaviest_hold_s'] === 40 && $ps['best_e1rm_kg'] === null, 'training stats: longest hold and heaviest hold');
[, $r] = api('report/week', null, ['date' => $today]);
$hr = array_values(array_filter($r['records'] ?? [], fn($x) => $x['kind'] === 'hold'));
check(count($hr) === 1 && $hr[0]['duration_s'] === 90 && $hr[0]['name'] === 'Plank', 'weekly report: a longer hold than before is a record');
[, $r] = api('routines/save', ['name' => 'Core plan', 'exercise_ids' => [$plank['id']], 'plan' => [['sets' => [['duration_s' => 45], ['duration_s' => 45, 'weight_kg' => 10], ['duration_s' => 'soon']]]]]);
$cp = $r['routine'] ?? null;
check($cp['plan'][0]['sets'][0]['duration_s'] === 45 && $cp['plan'][0]['sets'][1]['weight_kg'] == 10 && !isset($cp['plan'][0]['sets'][2]['duration_s']), 'routines plan holds');
api('routines/delete', ['id' => $cp['id']]);
api('workouts/delete', ['id' => $core]);
q('DELETE FROM workouts WHERE user_id = 1 AND date = ? AND name = ?', [$ago, 'Core']);
[$st, $r] = api('cardio/save', ['date' => $today, 'activity' => 'Run', 'setting' => 'track', 'laps' => 12, 'lap_m' => 400, 'lap_times' => [124, 122, 121, 'x', 120]]);
$tr = $r['session'] ?? null;
check($st === 200 && $tr['setting'] === 'track' && $tr['distance_m'] == 4800 && $tr['duration_s'] === 487 && count($tr['lap_times']) === 4, 'track: laps give the distance, lap times the duration');
[$st, $r] = api('cardio/save', ['date' => $today, 'activity' => 'Run', 'setting' => 'treadmill', 'duration_s' => 2100, 'distance_m' => 5632.7, 'incline_pct' => 1.5, 'resistance' => 9]);
$tm = $r['session'] ?? null;
check($tm['setting'] === 'treadmill' && abs($tm['elevation_m'] - 84.5) < 0.2 && $tm['resistance'] === null && $tm['record_key'] === 'Run, treadmill', 'treadmill: incline gives the climb, bike fields ignored');
[, $r] = api('cardio/save', ['date' => $today, 'activity' => 'Swim', 'setting' => 'treadmill', 'duration_s' => 600]);
check($r['session']['setting'] === null, 'a setting that does not fit the activity is dropped');
api('cardio/delete', ['id' => $r['session']['id']]);
[, $r] = api('training/stats');
$keys = array_column($r['cardio_records'], 'activity');
check(in_array('Run, treadmill', $keys, true) && in_array('Run', $keys, true), 'treadmill records kept apart from road and track');
api('cardio/delete', ['id' => $tr['id']]); api('cardio/delete', ['id' => $tm['id']]);

/* health */
[$st, $r] = api('health/items/save', ['name' => 'Vitamin D3', 'dose' => '2,000 IU', 'kind' => 'supplement', 'time_of_day' => 'morning', 'supply' => 30]);
$vd = $r['item']['id'] ?? 0;
check($st === 200 && $vd > 0, 'add a supplement');
[$st, $r] = api('health/dose', ['item_id' => $vd, 'date' => $today, 'taken' => true]);
check($st === 200 && $r['items'][0]['taken_at'] > 0 && $r['items'][0]['supply'] === 29, 'mark taken counts the supply down');
api('health/dose', ['item_id' => $vd, 'date' => $today, 'taken' => false]);
[, $r] = api('health/items', null, ['date' => $today]);
check($r['items'][0]['taken_at'] === null && $r['items'][0]['supply'] === 30, 'untick restores the supply');
[$st] = api('measurements/save', ['date' => $today, 'kind' => 'vo2max', 'value' => 46]);
[$st2] = api('measurements/save', ['date' => $today, 'kind' => 'vo2max', 'value' => 400]);
check($st === 200 && $st2 === 400, 'VO2 max saved, out-of-range rejected');
[$st, $r] = api('labs/save', ['date' => $yday, 'results' => [['marker' => 'LDL cholesterol', 'value' => 134, 'unit' => 'mg/dL', 'ref_high' => 99], ['marker' => 'HbA1c', 'value' => 5.3, 'unit' => '%', 'ref_low' => 4, 'ref_high' => 5.6], ['marker' => '', 'value' => 1]]]);
check($st === 200 && count($r['labs']) === 2, 'save a lab panel, blank rows skipped');
[$st, $r] = api('glucose/save', ['date' => $today, 'time' => '07:10', 'mg_dl' => 92, 'context' => 'fasting']);
[$st2] = api('glucose/save', ['date' => $today, 'mg_dl' => 900]);
check($st === 200 && $st2 === 400, 'blood sugar saved, out-of-range rejected');
[$st, $r] = api('health');
check($st === 200 && count($r['labs_latest']['out_of_range']) === 1 && $r['labs_latest']['out_of_range'][0]['marker'] === 'LDL cholesterol' && count($r['glucose']) === 1, 'health overview flags out-of-range labs');

/* habits */
[$st, $r] = api('habits', null, ['date' => $today]);
check($st === 200 && count($r['habits']) === 10, 'default habits created on first visit');
$byKind = []; foreach ($r['habits'] as $hb) $byKind[$hb['kind']] ??= $hb;
check($byKind['sleep']['done'] && $byKind['sleep']['auto'] && $byKind['sleep']['source'] === 'whoop', '7+ hours of sleep checks itself from WHOOP');
check(!$byKind['weigh_in']['done'], 'weigh-in not done yet');
api('weights/save', ['date' => $today, 'weight_kg' => 90]);
api('health/dose', ['item_id' => $vd, 'date' => $today, 'taken' => true]);
$check = array_values(array_filter($r['habits'], fn($x) => $x['kind'] === 'check'))[0];
api('habits/log', ['habit_id' => $check['id'], 'date' => $today, 'done' => true]);
api('habits/log', ['habit_id' => $check['id'], 'date' => $yday, 'done' => true]);
$mins = $byKind['minutes'];
api('habits/log', ['habit_id' => $mins['id'], 'date' => $today, 'value' => 42, 'done' => false]);
[, $r] = api('habits', null, ['date' => $today]);
$h = []; foreach ($r['habits'] as $hb) $h[$hb['id']] = $hb;
check($h[$byKind['weigh_in']['id']]['done'] && $h[$byKind['meds']['id']]['done'], 'weigh-in and meds check themselves');
check($h[$check['id']]['done'] && $h[$check['id']]['streak'] === 2, 'manual habit and its streak');
check($h[$mins['id']]['done'] && $h[$mins['id']]['value'] == 42, 'minutes habit done once the target is reached');
check(end($r['history'])['done'] >= 5, 'history counts today');
[$st, $r] = api('habits/save', ['name' => 'Read 20 pages', 'slot' => 'evening', 'kind' => 'check']);
check($st === 200 && $r['habit']['slot'] === 'evening', 'add a habit');
api('habits/delete', ['id' => $r['habit']['id']]);

/* journal */
[$st, $r] = api('journal/save', ['date' => $today, 'mood' => 4, 'energy' => 9, 'stress' => 2, 'body' => 'Easy run, felt good.', 'tags' => ['Training', 'Good sleep', 'Training']]);
check($st === 200 && $r['entry']['energy'] === 5 && $r['entry']['tags'] === ['Training', 'Good sleep'], 'journal entry saved, scales clamped, tags de-duplicated');
check(($r['entry']['context']['recovery'] ?? null) === 70 && ($r['entry']['context']['kcal'] ?? null) > 0, 'journal saves the day\'s context');
[, $r] = api('journal/list', null, ['q' => 'easy']);
check(count($r['entries']) === 1 && in_array('Training', $r['tags'], true), 'journal search and tags');
[, $r] = api('habits', null, ['date' => $today]);
check((bool) array_values(array_filter($r['habits'], fn($x) => $x['kind'] === 'journal'))[0]['done'], 'journal habit checks itself');


/* medication schedules */
[$st, $r] = api('health/items/save', ['name' => 'Metformin', 'dose' => '500 mg', 'kind' => 'medication', 'frequency' => 'twice', 'supply' => 18,
    'schedule' => ['times' => [['slot' => 'morning', 'time' => '08:00'], ['slot' => 'evening', 'time' => '19:00']]]]);
$met = $r['item'] ?? [];
check($st === 200 && $met['frequency'] === 'twice' && count($met['schedule']['times']) === 2 && $met['supply_days'] === 9, 'twice-daily item: two dose times, supply lasts 9 days');
$notToday = ((int) date('w') + 2) % 7;
[, $r] = api('health/items/save', ['name' => 'Weekly shot', 'kind' => 'medication', 'frequency' => 'weekly', 'schedule' => ['weekdays' => [$notToday]]]);
$wk = $r['item'];
[, $r] = api('health/items/save', ['name' => 'Ibuprofen', 'dose' => '200 mg', 'frequency' => 'prn', 'supply' => 20, 'schedule' => ['max' => 3]]);
$prn = $r['item'];
[, $r] = api('health/items/save', ['name' => 'B12', 'frequency' => 'interval', 'schedule' => ['every' => 3, 'start' => $today]]);
$b12 = $r['item'];
[, $r] = api('health/items', null, ['date' => $today]);
$by = array_column($r['items'], null, 'id');
check(count($by[$met['id']]['doses']) === 2 && !$by[$wk['id']]['due'] && $by[$wk['id']]['next_due'] > $today && $by[$b12['id']]['due'], 'due today: twice-daily has 2 doses, weekly not due (next date given), every-3-days due on its start');
[$st, $r] = api('health/dose', ['item_id' => $met['id'], 'date' => $today, 'slot' => 1, 'taken' => true]);
$m2 = array_column($r['items'], null, 'id')[$met['id']];
check($st === 200 && $m2['doses'][1]['taken_at'] && !$m2['doses'][0]['taken_at'] && $m2['taken_at'] === null && $m2['supply'] === 17, 'mark the second dose: first still open, supply 17');
[$st] = api('health/dose', ['item_id' => $met['id'], 'date' => $today, 'slot' => 5, 'taken' => true]);
check($st === 400, 'unknown dose slot rejected');
api('health/dose', ['item_id' => $prn['id'], 'date' => $today, 'taken' => true]);
[, $r] = api('health/dose', ['item_id' => $prn['id'], 'date' => $today, 'taken' => true]);
$p = array_column($r['items'], null, 'id')[$prn['id']];
check(count($p['taken_today']) === 2 && $p['supply'] === 18 && $p['doses'] === [], 'as-needed: each tap logs another dose');
[, $r] = api('habits', null, ['date' => $today]);
$medsHabit = array_values(array_filter($r['habits'], fn($x) => $x['kind'] === 'meds'))[0];
check(!$medsHabit['done'] && $medsHabit['due'] === 4 && $medsHabit['value'] == 2, 'meds habit counts scheduled doses (vitamin D, 2 metformin, B12), not as-needed');
api('health/dose', ['item_id' => $met['id'], 'date' => $today, 'slot' => 0, 'taken' => true]);
api('health/dose', ['item_id' => $b12['id'], 'date' => $today, 'taken' => true]);
[, $r] = api('habits', null, ['date' => $today]);
check(array_values(array_filter($r['habits'], fn($x) => $x['kind'] === 'meds'))[0]['done'], 'meds habit done once every due dose is taken');
[$st] = api('health/items/order', ['ids' => [$prn['id'], $vd, $met['id']]]);
[, $r] = api('health/items', null, ['all' => 1]);
check($st === 200 && $r['items'][0]['id'] === $prn['id'], 'reorder the meds list');

/* body measurements */
[$st, $r] = api('measurements/save_many', ['date' => $today, 'values' => ['waist' => 90.8, 'neck' => 40, 'hips' => 102.9, 'arm_l' => 38.7, 'body_fat' => 18.6]]);
check($st === 200 && count(array_filter($r['measurements'], fn($x) => $x['date'] === $today)) >= 5, 'save a set of body measurements');
[$st] = api('measurements/save_many', ['date' => $yday, 'values' => ['waist' => 91, 'neck' => 400]]);
[, $r] = api('measurements', null, ['kind' => 'waist']);
check($st === 400 && count($r['measurements']) === 1, 'one bad value rejects the whole set');
api('measurements/save_many', ['date' => $today, 'values' => ['arm_l' => null]]);
[$st, $r] = api('body');
check($st === 200 && !in_array('arm_l', array_column($r['measurements'], 'kind'), true) && in_array('hips', array_column($r['measurements'], 'kind'), true), 'body screen data; a blank value clears it');

/* progress photos */
$img = imagecreatetruecolor(60, 90); imagefill($img, 0, 0, imagecolorallocate($img, 120, 140, 160));
ob_start(); imagejpeg($img, null, 80); $jpeg = ob_get_clean();
[$st, $r] = api('photos/upload', ['date' => $today, 'pose' => 'front', 'data' => 'data:image/jpeg;base64,' . base64_encode($jpeg), 'thumb' => base64_encode($jpeg)]);
$ph = $r['photo'] ?? [];
check($st === 200 && $ph['width'] === 60 && $ph['height'] === 90, 'upload a progress photo');
[$st] = api('photos/upload', ['date' => $today, 'pose' => 'front', 'data' => base64_encode('<?php echo 1; ?>' . str_repeat('x', 200))]);
check($st === 400, 'non-JPEG upload rejected');
[$st, $raw, $type] = api('photos/file', null, ['id' => $ph['id'], 'size' => 'thumb'], ['raw' => true]);
check($st === 200 && $type === 'image/jpeg' && $raw === $jpeg, 'photo served to its owner');
[$st] = api('photos/file', null, ['id' => $ph['id']], ['raw' => true, 'anonymous' => true]);
check($st === 401, 'photo not served without signing in');
[, $r] = api('photos/upload', ['date' => $today, 'pose' => 'front', 'data' => base64_encode($jpeg)]);
[, $list] = api('photos');
check(count($list['photos']) === 1 && $list['photos'][0]['id'] === $r['photo']['id'] && count(glob("$tmp-data/photos/u1/*")) === 1, 'a new photo replaces the same pose and day, old file removed');
api('photos/delete', ['id' => $r['photo']['id']]);
check(count(glob("$tmp-data/photos/u1/*")) === 0, 'delete removes the file');
api('photos/upload', ['date' => $today, 'pose' => 'side', 'data' => base64_encode($jpeg)]);

/* smart scale sync */
[, $r] = api('sync/status');
check($r['has_key'] === false, 'no sync key yet');
[$st, $r] = api('sync/key', []);
$key = $r['key'] ?? '';
check($st === 200 && str_starts_with($key, 'ffs_'), 'make a sync key');
[$st] = api('sync/scale', ['weight' => 195.8], [], ['headers' => ['Content-Type: application/json'], 'anonymous' => true]);
check($st === 401, 'scale sync needs the key');
[$st, $r] = api('sync/scale', ['key' => $key, 'weight' => '195.8 lb', 'body_fat' => 0.191, 'date' => date('M j, Y', strtotime('-2 days')) . ' at 6:58 AM'], [], ['headers' => ['Content-Type: application/json'], 'anonymous' => true]);
[, $w] = api('weights', null, ['from' => date('Y-m-d', strtotime('-3 days'))]);
$sw = array_values(array_filter($w['weights'], fn($x) => $x['source'] === 'scale'))[0] ?? null;
check($st === 200 && $sw && abs($sw['weight_kg'] - 88.81) < 0.01 && $sw['body_fat'] == 19.1 && $sw['date'] === date('Y-m-d', strtotime('-2 days')), 'Shortcut-style weight, fraction body fat and date are understood');
[$st, $r] = api('sync/scale', ['samples' => [['weight' => 88.5, 'unit' => 'kg', 'date' => $yday], ['weight' => 88.4, 'unit' => 'kg', 'date' => $today]]], [], ['headers' => ['Content-Type: application/json', "Authorization: Bearer $key"], 'anonymous' => true]);
[, $s] = api('sync/status');
check($st === 200 && $r['saved'] === 2 && $s['uses'] === 2 && $s['count'] === 3, 'several samples with a bearer key');

/* stage 4: stretching */
[$st, $r] = api('stretch');
check($st === 200 && count($r['stretches']) >= 20 && count($r['routines']) === 3 && $r['routines'][0]['est_s'] > 60, 'stretch library and starter routines');
$pigeon = array_values(array_filter($r['stretches'], fn($x) => $x['name'] === 'Pigeon pose'))[0];
[$st, $r] = api('stretch/save', ['name' => 'Wall slides', 'area' => 'Shoulders', 'hold_s' => 3, 'reps' => 12]);
$wall = $r['stretch'] ?? null;
check($st === 200 && $wall['custom'] && $wall['hold_s'] === 5 && $wall['reps'] === 12 && !$wall['per_side'], 'add your own stretch (hold kept to at least 5 s)');
[$st] = api('stretch/routines/save', ['name' => 'Empty', 'items' => []]);
check($st === 400, 'a stretching routine needs a stretch');
$ub = array_values(array_filter(api('routines')[1]['routines'], fn($x) => $x['name'] === 'Upper A'))[0];
[$st, $r] = api('stretch/routines/save', ['name' => 'Upper cool-down', 'items' => [['stretch_id' => $pigeon['id'], 'hold_s' => 60], ['stretch_id' => $wall['id']], ['stretch_id' => 999999]],
    'attach' => [['type' => 'routine', 'id' => $ub['id'], 'when' => 'after'], ['type' => 'routine', 'id' => 999999, 'when' => 'after'], ['type' => 'cardio', 'activity' => 'Run', 'when' => 'after'], ['type' => 'cardio', 'activity' => 'Fly', 'when' => 'after']]]);
$cool = array_values(array_filter($r['routines'] ?? [], fn($x) => $x['name'] === 'Upper cool-down'))[0] ?? null;
check($st === 200 && count($cool['items']) === 2 && $cool['items'][0]['hold_s'] === 60 && count($cool['attach']) === 2 && $cool['est_s'] === 60 * 2 + 5 + 5 + 5, 'stretching routine keeps its stretches and real attachments only');
api('habits', null, ['date' => $today]);
$mob = q_one("SELECT id, target FROM habits WHERE user_id = 1 AND kind = 'mobility'");
check($mob && (float) $mob['target'] === 10.0, 'starter Stretch habit counts stretching sessions');
[$st, $r] = api('stretch/log', ['date' => $today, 'routine_id' => $cool['id'], 'duration_s' => 600, 'stretches' => 2]);
check($st === 200 && $r['session']['name'] === 'Upper cool-down' && $r['session']['duration_s'] === 600, 'log a stretching session');
[, $r] = api('habits', null, ['date' => $today, 'days' => 7]);
$mh = array_values(array_filter($r['habits'], fn($x) => $x['kind'] === 'mobility'))[0] ?? null;
check($mh && $mh['done'] && $mh['value'] == 10 && $mh['source'] === 'stretch', 'stretching habit ticks itself from the session');
[, $r] = api('stretch');
check($r['week']['sessions'] === 1 && $r['week']['minutes'] === 10, 'stretching totals for the week');

/* stage 4: workout schedule */
[$st] = api('schedule/save', ['kind' => 'strength', 'repeat' => 'weekly', 'weekdays' => [], 'ref_id' => $ub['id']]);
check($st === 400, 'weekly needs a day');
[$st] = api('schedule/save', ['kind' => 'strength', 'repeat' => 'weekly', 'weekdays' => [1], 'ref_id' => 999999]);
check($st === 400, 'strength needs one of your routines');
$wd = (int) date('w', strtotime($today));
$tomorrow = date('Y-m-d', strtotime("$today 12:00 +1 day"));
[$st, $r] = api('schedule/save', ['kind' => 'strength', 'repeat' => 'weekly', 'weekdays' => [$wd, 9], 'every_n' => 1, 'ref_id' => $ub['id'], 'time' => '06:00',
    'start_date' => $today, 'remind_min' => 30, 'cooldown_id' => $cool['id'], 'warmup_id' => 999999]);
$sLift = $r['id'] ?? 0;
$row = array_values(array_filter($r['schedule'] ?? [], fn($x) => $x['id'] === $sLift))[0] ?? null;
check($st === 200 && $row['title'] === 'Upper A' && $row['weekdays'] === [$wd] && $row['cooldown_id'] === $cool['id'] && $row['warmup_id'] === null, 'weekly strength session saved; bad days and links dropped');
[, $r] = api('schedule/save', ['kind' => 'cardio', 'repeat' => 'days', 'every_n' => 2, 'activity' => 'Run', 'setting' => 'treadmill', 'detail' => '5 km', 'title' => 'Run', 'start_date' => $today, 'time' => '18:00']);
$sRun = $r['id'];
[, $r] = api('schedule/save', ['kind' => 'stretch', 'repeat' => 'once', 'ref_id' => $cool['id'], 'start_date' => $tomorrow, 'time' => '07:00']);
$sOnce = $r['id'];
[$st, $r] = api('schedule', null, ['from' => $today, 'to' => date('Y-m-d', strtotime("$today 12:00 +13 days"))]);
$lifts = array_values(array_filter($r['occurrences'], fn($o) => $o['schedule_id'] === $sLift));
$runs = array_values(array_filter($r['occurrences'], fn($o) => $o['schedule_id'] === $sRun));
$onceO = array_values(array_filter($r['occurrences'], fn($o) => $o['schedule_id'] === $sOnce));
check(count($lifts) === 2 && $lifts[0]['date'] === $today && count($runs) === 7 && $runs[1]['date'] === date('Y-m-d', strtotime("$today 12:00 +2 days")) && count($onceO) === 1 && $onceO[0]['date'] === $tomorrow, 'occurrences: weekly, every 2 days, once');
check($runs[0]['setting'] === 'treadmill' && $runs[0]['detail'] === '5 km' && $lifts[0]['done'] === true, "planned sessions carry their details; today's Upper A counts as done");
check($r['occurrences'][0]['date'] <= $r['occurrences'][count($r['occurrences']) - 1]['date'], 'occurrences sorted by date');
[$st, $r] = api('schedule/exception', ['id' => $sRun, 'date' => $runs[1]['date'], 'action' => 'move', 'to_date' => $runs[1]['date'], 'to_time' => '06:30']);
$moved = array_values(array_filter($r['occurrences'], fn($o) => $o['schedule_id'] === $sRun && $o['date'] === $runs[1]['date']))[0] ?? null;
check($moved && $moved['time'] === '06:30' && $moved['moved_from'] === $runs[1]['date'], 'move one date to a new time');
[, $r] = api('schedule/exception', ['id' => $sRun, 'date' => $runs[2]['date'], 'action' => 'skip']);
check(!array_filter($r['occurrences'], fn($o) => $o['schedule_id'] === $sRun && $o['date'] === $runs[2]['date']), 'skip one date');
[, $r] = api('schedule/exception', ['id' => $sRun, 'date' => $runs[2]['date'], 'action' => 'restore']);
check((bool) array_filter($r['occurrences'], fn($o) => $o['schedule_id'] === $sRun && $o['date'] === $runs[2]['date']), 'undo a skip');
api('stretch/routines/delete', ['id' => $cool['id']]);
[, $r] = api('schedule');
$liftRow = array_values(array_filter($r['schedule'], fn($x) => $x['id'] === $sLift))[0] ?? ['cooldown_id' => 'missing'];
check(!array_filter($r['schedule'], fn($x) => $x['id'] === $sOnce) && $liftRow['cooldown_id'] === null, 'deleting a stretching routine takes it off the schedule');
[$st, $r] = api('export');
check(isset($r['stretches'], $r['stretch_sessions'], $r['workout_schedule']) && count($r['workout_schedule']) === 2 && count($r['stretch_sessions']) === 1, 'export includes stretching and the schedule');

/* push and reminders */
require_once __DIR__ . '/../api/lib/auth.php';
foreach (['settings', 'cardio', 'health', 'habits', 'photos', 'backup', 'push', 'reminders', 'rest', 'whoop'] as $lib) require_once __DIR__ . "/../api/lib/$lib.php";
[$st, $r] = api('push/key');
check($st === 200 && strlen(b64u_dec($r['public_key'])) === 65, 'VAPID public key served');
[, $uaPub] = p256_new();
[$st, $r] = api('push/subscribe', ['endpoint' => 'https://push.example.test/sub/abc', 'keys' => ['p256dh' => b64u($uaPub), 'auth' => b64u(random_bytes(16))], 'device' => 'Test phone']);
check($st === 200 && $r['devices'] === 1, 'subscribe this device');
[$st] = api('push/subscribe', ['endpoint' => 'http://insecure.test/x', 'keys' => ['p256dh' => b64u($uaPub), 'auth' => b64u(random_bytes(16))]]);
check($st === 400, 'insecure endpoint rejected');
$now = time();
[$st, $r] = api('settings', ['reminders' => ['weigh_in' => ['time' => date('H:i', $now - 120)], 'food' => ['time' => '25:99']]]);
check($st === 200 && $r['settings']['reminders']['food']['time'] === '20:30' && $r['settings']['reminders']['meds']['on'] === true, 'reminder settings saved and cleaned');
[, $r] = api('health/items/save', ['id' => $met['id'], 'name' => 'Metformin', 'frequency' => 'twice', 'schedule' => ['times' => [['slot' => 'morning', 'time' => '08:00'], ['slot' => 'evening', 'time' => date('H:i', $now - 60)]]]]);
api('health/dose', ['item_id' => $met['id'], 'date' => $today, 'slot' => 1, 'taken' => false]);
$sent = [];
$GLOBALS['ff_http_mock'] = function ($method, $url, $headers, $body) use (&$sent) { $sent[] = compact('url', 'headers', 'body'); return [201, '']; };
$keysSent = run_reminders_for(1, $now);
check(in_array('med:' . $met['id'] . ':1', $keysSent, true) && !in_array('weigh_in', $keysSent, true), 'reminder for an untaken dose; weigh-in skipped because it is logged');
check(isset($sent[0]) && $sent[0]['headers']['Content-Encoding'] === 'aes128gcm' && str_starts_with($sent[0]['headers']['Authorization'], 'vapid t='), 'push request is encrypted and VAPID-signed');
$before = count($sent);
run_reminders_for(1, $now + 300);
check(count($sent) === $before, 'a reminder is sent once a day');

/* rest timer alarm: a push to this one device when the rest ends */
[$st] = api('rest/schedule', ['endpoint' => 'https://push.example.test/sub/other', 'in_seconds' => 90]);
check($st === 400, 'rest alarm needs reminders on for this device');
[$st] = api('rest/schedule', ['endpoint' => 'https://push.example.test/sub/abc', 'in_seconds' => 5000]);
check($st === 400, 'rest alarm longer than 15 minutes rejected');
[$st, $r] = api('rest/schedule', ['endpoint' => 'https://push.example.test/sub/abc', 'in_seconds' => 120, 'title' => 'Rest over', 'body' => 'Bench press set 3', 'url' => '#/train/active']);
check($st === 200 && $r['ok'] && abs($r['fire_at'] - time() - 120) <= 2, 'rest alarm scheduled');
[$st] = api('rest/schedule', ['endpoint' => 'https://push.example.test/sub/abc', 'in_seconds' => 90, 'url' => 'javascript:alert(1)']);
check((int) q_val('SELECT COUNT(*) FROM rest_alarms') === 1 && q_val('SELECT url FROM rest_alarms') === '#/train/active', 'a new rest replaces the old alarm; odd links are ignored');
$sent = [];
$GLOBALS['ff_http_mock'] = function ($method, $url, $headers, $body) use (&$sent) { $sent[] = compact('url', 'headers', 'body'); return [201, '']; };
check(run_rest_alarms()['sent'] === 0 && !$sent, 'nothing sent before the rest ends');
q('UPDATE rest_alarms SET fire_at = ?', [time() - 5]);
check(run_rest_alarms()['sent'] === 1 && count($sent) === 1 && $sent[0]['url'] === 'https://push.example.test/sub/abc' && $sent[0]['headers']['TTL'] === '90', 'due rest alarm pushed to that device only');
check((int) q_val('SELECT COUNT(*) FROM rest_alarms') === 0 && run_rest_alarms()['sent'] === 0, 'a rest alarm is sent once');
api('rest/schedule', ['endpoint' => 'https://push.example.test/sub/abc', 'in_seconds' => 60]);
q('UPDATE rest_alarms SET fire_at = ?', [time() - 600]);
check(run_rest_alarms()['sent'] === 0 && (int) q_val('SELECT COUNT(*) FROM rest_alarms') === 0, 'a rest alarm missed by minutes is dropped, not sent late');
api('rest/schedule', ['endpoint' => 'https://push.example.test/sub/abc', 'in_seconds' => 60]);
[$st] = api('rest/cancel', ['endpoint' => 'https://push.example.test/sub/abc']);
check($st === 200 && (int) q_val('SELECT COUNT(*) FROM rest_alarms') === 0, 'rest alarm cancelled');
[$st, $r] = api('settings', ['rest_alarm' => ['tone' => 'foghorn', 'volume' => 3, 'notify' => false], 'rest_seconds' => 5]);
check($st === 200 && $r['settings']['rest_alarm']['tone'] === 'bell' && $r['settings']['rest_alarm']['volume'] == 1 && $r['settings']['rest_alarm']['notify'] === false && $r['settings']['rest_alarm']['sound'] === true && $r['settings']['rest_seconds'] === 15, 'rest timer settings saved and cleaned');
api('settings', ['rest_alarm' => ['notify' => true], 'rest_seconds' => 120]);

/* reminder before a scheduled session */
foreach (['stretch', 'schedule'] as $lib) require_once __DIR__ . "/../api/lib/$lib.php";
// Stay within today, so the test passes late at night too.
$soon = min(time() + 20 * 60, strtotime("today 23:59"));
q('DELETE FROM workout_schedule WHERE user_id = 1');
db_insert('workout_schedule', ['user_id' => 1, 'kind' => 'cardio', 'activity' => 'Row', 'title' => 'Row', 'detail' => '30 min', 'repeat_kind' => 'once', 'weekdays' => '[]', 'every_n' => 1,
    'start_date' => date('Y-m-d', $soon), 'time' => date('H:i', $soon), 'remind_min' => 30, 'exceptions' => '{}', 'created_at' => time()]);
$sent = [];
$GLOBALS['ff_http_mock'] = function ($method, $url, $headers, $body) use (&$sent) { $sent[] = compact('url', 'headers', 'body'); return [201, '']; };
$keys = run_reminders_for(1, time());
check((bool) array_filter($keys, fn($k) => str_starts_with($k, 'sched:')), 'reminder before a scheduled session');
$n = count($sent);
run_reminders_for(1, time() + 60);
check(count($sent) === $n, 'a scheduled-session reminder is sent once');
q('DELETE FROM workout_schedule WHERE user_id = 1');

$GLOBALS['ff_http_mock'] = fn() => [410, ''];
push_to_user(1, ['title' => 'x']);
check((int) q_val('SELECT COUNT(*) FROM push_subscriptions') === 0, 'expired subscription removed on 410');
unset($GLOBALS['ff_http_mock']);

/* backups */
[$st, $r] = api('backups/run', []);
check($st === 200 && $r['count'] >= 1 && $r['last']['size'] > 100, 'back up now');
[$st, $raw, $type] = api('backups/download', null, ['name' => 'latest'], ['raw' => true]);
check($st === 200 && substr($raw, 0, 2) === "\x1f\x8b" && $type === 'application/gzip', 'download the latest backup (gzip)');
if ($my) {
    $sql = gzdecode($raw);
    check(str_contains($sql, 'CREATE TABLE `med_doses`') && preg_match('/INSERT INTO `med_doses` VALUES/', $sql) && str_contains($sql, 'SET FOREIGN_KEY_CHECKS = 1'), 'MySQL backup is a complete SQL dump');
} else {
    $restored = "$tmp-restore.sqlite";
    file_put_contents($restored, gzdecode($raw));
    $rp = new PDO("sqlite:$restored");
    check((int) $rp->query('SELECT COUNT(*) FROM med_doses')->fetchColumn() > 0, 'backup restores to a working database');
    $rp = null;
}
[$st] = api('backups/download', null, ['name' => '../config.php'], ['raw' => true]);
check($st === 404, 'backup download only serves backup files');
[$st, $r] = api('cron/tick', null, ['key' => str_repeat('x', 32)], ['anonymous' => true]);
check($st === 200 && isset($r['reminders']), 'cron tick runs');
[$st] = api('cron/tick', null, ['key' => 'wrong'], ['anonymous' => true]);
check($st === 403, 'cron tick needs the key');

/* weekly report, insights, overviews */
[$st, $r] = api('report/week', null, ['date' => $today]);
check($st === 200 && $r['training']['lifts'] >= 1 && isset($r['previous'], $r['habits']), 'weekly report totals');
// Bench: 100 x 5 yesterday, 100 x 6 today. It's a new record only when yesterday falls in the previous week.
check(count(array_filter($r['records'], fn($x) => $x['kind'] === 'e1rm' && $x['name'] === 'Bench press')) === (date('N') === '1' ? 1 : 0), 'records are judged against earlier weeks only');
[$st, $r] = api('insights/data', null, ['from' => date('Y-m-d', strtotime('-7 days'))]);
check($st === 200 && !empty($r['days'][$today]['lifts']) && ($r['days'][$today]['journal']['mood'] ?? null) === 4 && !empty($r['days'][$yday]['cardio']), 'insights per-day data: lifts, cardio and journal');
[$st, $r] = api('foods/top');
check($st === 200 && count($r['foods']) === 2, 'most-logged foods');
[, $pl] = api('plans');
[$st] = api('plans/order', ['ids' => array_column($pl['plans'], 'id')]);
check($st === 200, 'reorder meal plans');
[, $sm] = api('summary', null, ['from' => $today, 'to' => $today]);
check(array_key_exists('fiber', $sm['days'][0]), 'summary includes fiber');

/* stage 2: micronutrients */
[$st, $r] = api('auth/status');
check($st === 200 && $r['user']['is_admin'] === true && $r['user']['name'] === 'Tim', 'the existing user becomes the first admin');
$spinach = ['source' => 'usda', 'source_id' => '999001', 'name' => 'Spinach, raw', 'kcal' => 23, 'protein' => 2.9, 'carbs' => 3.6, 'fat' => 0.4, 'fiber' => 2.2, 'sugar' => 0.4, 'sodium' => 79,
    'micros' => ['iron' => 2.7, 'vit_k' => 483, 'potassium' => 558, 'bogus' => 5]];
[$st, $r] = api('diary/add', ['date' => $today, 'meal' => 'Lunch', 'food' => $spinach, 'grams' => 200]);
$sp = $r['entry'] ?? [];
check($st === 200 && abs(($sp['micros']['iron'] ?? 0) - 5.4) < 0.01 && abs(($sp['micros']['sodium'] ?? 0) - 158) < 0.01 && !isset($sp['micros']['bogus']), 'entry nutrients are scaled from the food, unknown keys dropped');
[$st, $r] = api('diary/update', ['id' => $sp['id'], 'grams' => 100]);
check($st === 200 && abs($r['entry']['micros']['vit_k'] - 483) < 0.01, 'changing the amount rescales nutrients');
[$st, $r] = api('diary/add', ['date' => $today, 'meal' => 'Lunch', 'quick' => ['name' => 'Mystery', 'kcal' => 300]]);
[$st, $r] = api('nutrients', null, ['date' => $today]);
check($st === 200 && abs($r['day']['totals']['potassium'] - 558) < 0.01 && $r['day']['totals']['vit_d'] === null && $r['day']['covered'] < $r['day']['entries'], 'nutrient totals: known values add up, unreported ones are unknown, coverage counted');
check(($r['day']['sources']['iron'][0]['name'] ?? '') === 'Spinach, raw' && $r['week']['days'] >= 1, 'nutrient sources and 7-day average');
[$st, $r] = api('foods/save', ['food' => ['source' => 'custom', 'name' => 'Label bar', 'kcal' => 400, 'protein' => 20, 'carbs' => 40, 'fat' => 15, 'sodium' => 300, 'micros' => ['sat_fat' => 6, 'calcium' => 200]]]);
check($st === 200 && $r['food']['micros']['sat_fat'] == 6 && $r['food']['sodium'] == 300, 'custom food keeps label nutrients');
db_insert('foods', ['user_id' => 1, 'source' => 'usda', 'source_id' => '999002', 'name' => 'Old food', 'kcal' => 100, 'created_at' => time(), 'last_used_at' => time()]);
[$st, $r] = api('nutrients', null, ['date' => $today]);
check($r['missing'] === 1, 'saved USDA foods without nutrients are counted for filling in');

/* stage 2: drinks */
[$st, $r] = api('drinks/add', ['date' => $today, 'kind' => 'water', 'amount' => 710]);
[$st, $r] = api('drinks/add', ['date' => $today, 'kind' => 'water', 'amount' => -1000]);
check($st === 200 && $r['totals']['water'] == 0, 'taking water off never goes below zero');
api('drinks/add', ['date' => $today, 'kind' => 'water', 'amount' => 3000]);
// Both drinks in the past, with the cut-off between them, so this works at any time of day.
$cafA = max(strtotime("$today 00:01"), time() - 3600); $cafB = time() - 60;
api('settings', ['drinks' => ['caffeine_cutoff' => date('H:i', intdiv($cafA + $cafB, 2))]]);
api('drinks/add', ['date' => $today, 'kind' => 'caffeine', 'amount' => 95, 'label' => 'Coffee', 'logged_at' => $cafA]);
[$st, $r] = api('drinks/add', ['date' => $today, 'kind' => 'caffeine', 'amount' => 200, 'label' => 'Pre-workout', 'logged_at' => $cafB]);
check($st === 200 && $r['totals']['caffeine'] == 295, 'caffeine adds up');
[$st, $r] = api('drinks/add', ['date' => $today, 'kind' => 'alcohol', 'amount' => 1, 'label' => 'Beer', 'kcal' => 150, 'carbs' => 13, 'log_food' => true, 'meal' => 'Snacks']);
$beer = end($r['drinks']);
[, $d] = api('diary', null, ['date' => $today]);
$beerEntry = array_values(array_filter($d['entries'], fn($e) => $e['id'] === $beer['diary_entry_id']))[0] ?? null;
check($st === 200 && $r['logged_food'] && $beerEntry && $beerEntry['kcal'] == 150 && $beerEntry['carbs'] == 13 && $r['alcohol_week'] >= 1, 'a drink can add its calories to the food log');
[$st, $r] = api('drinks/delete', ['id' => $beer['id']]);
check($st === 200 && !q_val('SELECT id FROM diary_entries WHERE id = ?', [$beer['diary_entry_id']]), 'removing the drink removes its food log entry');
[$st] = api('drinks/add', ['date' => $today, 'kind' => 'soda', 'amount' => 1]);
[$st2] = api('drinks/add', ['date' => $today, 'kind' => 'caffeine', 'amount' => 5000]);
check($st === 400 && $st2 === 400, 'unknown drinks and silly amounts are refused');
[$st, $r] = api('habits/save', ['name' => 'Drink water', 'kind' => 'water', 'slot' => 'day']);
[, $r] = api('habits', null, ['date' => $today, 'days' => 1]);
$wh = array_values(array_filter($r['habits'], fn($x) => $x['kind'] === 'water'))[0] ?? null;
check($wh && $wh['done'] && $wh['value'] == 3000, 'water habit checks itself at the goal');
[$st, $r] = api('insights/data', null, ['from' => $today]);
check(($r['days'][$today]['drinks']['late_caffeine'] ?? null) == 200 && $r['days'][$today]['drinks']['caffeine'] == 295, 'insights data includes drinks and caffeine after the cut-off');

/* stage 2: settings for drinks, nutrient targets, phases */
[$st, $r] = api('settings', ['drinks' => ['water_goal_ml' => 99999, 'caffeine_cutoff' => '25:00', 'show' => ['water', 'beer']], 'nutrient_targets' => ['sodium' => 1800, 'fiber' => 35, 'x y' => 3]]);
$sx = $r['settings'];
check($sx['drinks']['water_goal_ml'] == 8000 && $sx['drinks']['caffeine_cutoff'] === '14:00' && $sx['drinks']['show'] === ['water'], 'drink settings are kept in range');
check($sx['nutrient_targets'] == ['sodium' => 1800, 'fiber' => 35], 'nutrient targets saved, bad keys dropped');
[$st, $r] = api('settings', ['nutrient_targets' => ['fiber' => 0], 'drinks' => ['show' => ['water', 'caffeine', 'alcohol']]]);
check($r['settings']['nutrient_targets'] == ['sodium' => 1800], 'a zero clears a nutrient target');
[$st, $r] = api('settings', ['phases' => ['start' => $today, 'items' => [['type' => 'lose', 'rate_pct' => 9, 'weeks' => 8], ['type' => 'break', 'weeks' => 2, 'rate_pct' => 1], ['type' => 'reverse'], ['type' => 'nonsense']]]]);
$ph = $r['settings']['phases'];
check(count($ph['items']) === 4 && $ph['items'][0]['rate_pct'] == 1.5 && $ph['items'][1]['rate_pct'] == 0 && $ph['items'][2]['step_kcal'] === 75 && $ph['items'][3]['type'] === 'maintain' && strlen($ph['items'][0]['id']) > 0, 'diet phases are cleaned up');

/* stage 2: more than one user */
$jar2 = "$tmp.cookies2";
[$st, $r] = api('admin/users/create', ['name' => 'Sarah', 'username' => 'Sarah']);
$sarah = $r['user'] ?? []; $pw = $r['temp_password'] ?? '';
check($st === 200 && $sarah['username'] === 'sarah' && $sarah['must_change_pw'] && preg_match('/^[a-z]+-[a-z]+-\d{4}$/', $pw), 'admin creates a user with a temporary password');
[$st] = api('admin/users/create', ['username' => 'SARAH']);
[$st2] = api('admin/users/create', ['username' => 'no']);
check($st === 400 && $st2 === 400, 'duplicate and too-short usernames are refused');
check((int) q_val('SELECT COUNT(*) FROM exercises WHERE user_id = ?', [$sarah['id']]) > 10, 'new user starts with the exercise library');
[$st, $r] = api('auth/login', ['username' => 'SARAH', 'password' => $pw], [], ['jar' => $jar2]);
check($st === 200 && $r['user']['must_change_pw'], 'new user signs in (username in any case) and must choose a password');
[$st] = api('diary', null, ['date' => $today], ['jar' => $jar2]);
check($st === 403, 'nothing else works until they do');
[$st] = api('auth/set_password', ['new' => 'short'], [], ['jar' => $jar2]);
[$st2, $r] = api('auth/set_password', ['new' => 'sarahs-own-password'], [], ['jar' => $jar2]);
check($st === 400 && $st2 === 200 && !$r['user']['must_change_pw'], 'they set their own password');
[$st, $r] = api('diary', null, ['date' => $today], ['jar' => $jar2]);
check($st === 200 && count($r['entries']) === 0, "a new user doesn't see anyone else's food log");
api('diary/delete', ['id' => $sp['id']], [], ['jar' => $jar2]);
check((bool) q_val('SELECT id FROM diary_entries WHERE id = ?', [$sp['id']]), "and can't delete someone else's entries");
[$st] = api('admin/users', null, [], ['jar' => $jar2]);
check($st === 403, 'members cannot manage users');
api('drinks/add', ['date' => $today, 'kind' => 'water', 'amount' => 500], [], ['jar' => $jar2]);
[$st] = api('admin/users/signout', ['id' => $sarah['id']]);
[$st2] = api('drinks', null, ['date' => $today], ['jar' => $jar2]);
check($st === 200 && $st2 === 401, 'sign out everywhere ends their open session');
[$st] = api('admin/users/update', ['id' => $sarah['id'], 'disabled' => true]);
[$st2, $r] = api('auth/login', ['username' => 'sarah', 'password' => 'sarahs-own-password'], [], ['jar' => $jar2]);
check($st === 200 && $st2 === 403 && str_contains($r['error'], 'paused'), 'a paused account cannot sign in');
api('admin/users/update', ['id' => $sarah['id'], 'disabled' => false]);
[$st, $r] = api('admin/users/reset', ['id' => $sarah['id']]);
[$st2] = api('auth/login', ['username' => 'sarah', 'password' => $r['temp_password'] ?? ''], [], ['jar' => $jar2]);
check($st === 200 && $st2 === 200 && q_val('SELECT must_change_pw FROM users WHERE id = ?', [$sarah['id']]) == 1, 'reset password gives a new temporary one');
[$st] = api('admin/users/update', ['id' => 1, 'is_admin' => false]);
[$st2] = api('admin/users/update', ['id' => 1, 'disabled' => true]);
[$st3] = api('admin/users/delete', ['id' => 1, 'confirm' => 'tim']);
check($st === 400 && $st2 === 400 && $st3 === 400, "an admin can't demote, pause or delete themselves");
[$st] = api('admin/users/delete', ['id' => $sarah['id'], 'confirm' => 'nope']);
[$st2, $r] = api('admin/users/delete', ['id' => $sarah['id'], 'confirm' => 'Sarah']);
check($st === 400 && $st2 === 200 && count($r['users']) === 1, 'deleting needs the username typed');
check(!q_val('SELECT COUNT(*) FROM drinks WHERE user_id = ?', [$sarah['id']]) && !q_val('SELECT COUNT(*) FROM exercises WHERE user_id = ?', [$sarah['id']]), 'deleting a user deletes their data');
[$st] = api('drinks', null, ['date' => $today]);
check($st === 200, 'the admin is still signed in');

/* your own name and username */
[$st] = api('auth/account', ['username' => 'timf', 'current' => 'wrong-password']);
check($st === 400, 'changing your username needs your current password');
db_insert('users', ['username' => 'taken', 'password_hash' => 'x', 'created_at' => time()]);
[$st] = api('auth/account', ['username' => 'Taken', 'current' => 'testpass1234']);
check($st === 400, "you can't take someone else's username");
[$st, $r] = api('auth/account', ['username' => 'TimF', 'name' => 'Tim Farrell', 'current' => 'testpass1234']);
check($st === 200 && $r['user']['username'] === 'timf' && $r['user']['name'] === 'Tim Farrell', 'change your own username and name');
[$st] = api('auth/login', ['username' => 'timf', 'password' => 'testpass1234'], [], ['jar' => "$tmp.cookies3"]);
check($st === 200, 'sign in with the new username');
api('auth/account', ['username' => 'tim', 'current' => 'testpass1234']);
q("DELETE FROM users WHERE username = 'taken'");

/* export */
[$st, $r] = api('export');
check($st === 200 && count($r['journal']) === 1 && count($r['lab_results']) === 2 && count($r['meal_plans']) === 1 && isset($r['habits'], $r['blood_sugar'], $r['measurements'], $r['cardio']), 'export includes the new data');
check(count($r['progress_photos']) === 1 && isset($r['medications_and_supplements'][0]['schedule']) && count($r['doses_taken']) >= 4, 'export includes photos (list only), med schedules and doses');

/* The expanded exercise model, blocks and records */
$exs = api('exercises')[1]['exercises'];
$byName = []; foreach ($exs as $e) $byName[$e['name']] = $e;
check(($byName['Bench press']['category'] ?? '') === 'Strength' && $byName['Bench press']['load_type'] === 'external' && $byName['Bench press']['equip_list'] === ['Barbell'], 'existing lifts become Strength with external load');
check(($byName['Weighted pull-up']['category'] ?? '') === 'Bodyweight' && $byName['Weighted pull-up']['load_type'] === 'bw_plus' && in_array('Pull-up bar', $byName['Weighted pull-up']['equip_list'], true), 'weighted pull-up is bodyweight plus added, on a pull-up bar');
check(($byName['Box jump']['measures'] ?? null) === ['height', 'reps'] && ($byName['Band face pull']['load_type'] ?? '') === 'band' && ($byName['Rower']['measures'] ?? null) === ['calories', 'time'], 'new starters: box jump, band face pull, rower');
[$st, $r] = api('exercises/save', ['name' => 'Depth jump', 'category' => 'Plyometric', 'measures' => ['height', 'reps', 'distance'], 'load_type' => 'bodyweight', 'equip_list' => ['Plyo box', 'Spaceship'],
    'secondary' => ['Glutes'], 'sides' => 'both', 'rep_lo' => 8, 'rep_hi' => 5, 'bw_share' => 3]);
$dj = $r['exercise'];
check($st === 200 && $dj['measures'] === ['height', 'reps'] && $dj['equip_list'] === ['Plyo box'] && $dj['kind'] === 'plyo' && $dj['rep_lo'] === 5 && $dj['rep_hi'] === 8 && $dj['bw_share'] == 1.5 && $dj['secondary'] === ['Glutes'],
    'save an exercise in the new model: two measures, known equipment, sorted rep range, kind from category');
$sled = $byName['Sled push']['id']; $face = $byName['Band face pull']['id']; $assist = $byName['Assisted pull-up']['id']; $box = $byName['Box jump']['id']; $row = $byName['Rower']['id'];
[$st, $r] = api('workouts/save', ['date' => $yday, 'name' => 'Hybrid A', 'duration_min' => 40, 'sets' => [
    ['exercise_id' => $assist, 'reps' => 8, 'weight_kg' => 20, 'block' => 'A'], ['exercise_id' => $face, 'reps' => 15, 'band' => 'Black + Red', 'block' => 'A'],
    ['exercise_id' => $box, 'reps' => 5, 'height_cm' => 81], ['exercise_id' => $sled, 'distance_m' => 20, 'duration_s' => 21, 'weight_kg' => 80],
    ['exercise_id' => $row, 'kcal' => 12, 'duration_s' => 60, 'block' => 'C'], ['exercise_id' => $row, 'kcal' => 13, 'duration_s' => 60, 'block' => 'bad']],
    'blocks' => [['label' => 'A', 'format' => 'superset', 'rounds' => 3, 'rest_s' => 90], ['label' => 'C', 'format' => 'emom', 'minutes' => 8, 'hit' => [true, true, false], 'target' => '12 cal'], ['label' => '1x', 'format' => 'emom']]]);
$hyb = $r['workout']['id'] ?? 0;
[$st, $r] = api('workouts/get', null, ['id' => $hyb]);
$w = $r['workout'] ?? [];
check($st === 200 && count($w['blocks']) === 2 && $w['blocks'][1]['hit'] === [true, true, false] && $w['sets'][0]['block'] === 'A' && $w['sets'][5]['block'] === null, 'blocks and set blocks are saved; bad labels dropped');
check($w['sets'][1]['band'] === 'Black + Red' && $w['sets'][2]['height_cm'] == 81 && $w['sets'][3]['distance_m'] == 20 && $w['sets'][4]['kcal'] == 12, 'set extras: band, height, distance, calories');
check(abs($w['volume_kg']) < 0.01, 'bodyweight, band, plyo and conditioning sets add no weight volume');
[$st, $r] = api('settings', ['bands' => [['name' => 'Red', 'kind' => 'loop', 'lo_kg' => 7, 'hi_kg' => 16], ['name' => 'Black', 'kind' => 'loop', 'lo_kg' => 16, 'hi_kg' => 39], ['name' => '', 'kind' => 'loop']]]);
check($st === 200 && count($r['settings']['bands']) === 2 && $r['settings']['bands'][0]['color'] === '#9AA6B3', 'bands save, blank ones dropped');
[$st, $r] = api('cardio/save', ['date' => $yday, 'activity' => 'Boxing', 'effort' => 8, 'detail' => ['style' => 'Heavy bag', 'rounds' => 6, 'round_s' => 180, 'rest_s' => 60]]);
check($st === 200 && $r['session']['duration_s'] === 6 * 180 + 5 * 60 && $r['session']['detail']['rounds'] === 6, 'boxing rounds: time from rounds, round and rest');
[$st, $r] = api('training/records');
$rec = []; foreach ($r['records'] as $x) $rec[$x['name'] . '|' . $x['what']] = $x;
check($st === 200 && ($rec['Box jump|Highest']['value']['v'] ?? 0) == 81 && ($rec['Band face pull|Heaviest band, 15 reps']['value']['v'] ?? '') === 'Black + Red'
    && ($rec['Sled push|Fastest 20 m, heaviest load']['value']['v'] ?? 0) === 21 && ($rec['Assisted pull-up|Least assistance for 8 reps']['value']['v'] ?? 0) == 20
    && isset($rec['Bench press|Best estimated max']) && ($rec['Boxing, heavy bag|Most 3-minute rounds']['value']['v'] ?? 0) === 6 && isset($rec['Rower|Most calories a minute']),
    'records of every kind: jump, band, sled, assisted, lift, rounds, machine');
[$st, $r] = api('training/records', null, ['series' => 1]);
$byKey = []; foreach ($r['records'] as $x) $byKey[$x['name'] . '|' . $x['what']] = $x;
$keys = array_column($r['records'], 'key');
check($st === 200 && count($keys) === count(array_unique($keys)) && !in_array(null, $keys, true), 'every record has its own key');
$sp = $byKey['Sled push|Fastest 20 m, heaviest load'] ?? []; $ap = $byKey['Assisted pull-up|Least assistance for 8 reps'] ?? [];
check(($sp['lower'] ?? false) && ($ap['lower'] ?? false) && !($byKey['Box jump|Highest']['lower'] ?? true), 'records where lower is better are marked');
check(($byKey["Box jump|Highest"]["points"][0] ?? null) == [$yday, 81, null] && ($byKey['Boxing, heavy bag|Most 3-minute rounds']['points'][0][1] ?? 0) == 6
    && ($byKey['Band face pull|Heaviest band, 15 reps']['points'][0][1] ?? 0) > 0, 'series: each session as a number, bands as their weight');
[$st, $d] = api('training/record', null, ['key' => $byKey['Bench press|Best estimated max']['key'] ?? '']);
check($st === 200 && array_column($d['measures'], 'id') === ['main', 'heaviest', 'reps', 'volume'] && $d['measures'][0]['label'] === 'Est. max', 'a lift opens with estimated max, heaviest, best reps and volume');
[$st, $d] = api('training/record', null, ['key' => $byKey['Boxing, heavy bag|Most 3-minute rounds']['key'] ?? '']);
check($st === 200 && array_column($d['measures'], 'label') === ['Rounds', 'Total time', 'Per week'] && $d['measures'][2]['agg'] === 'week_sum' && count($d['recent']) >= 1, 'rounds open with rounds, total time and per week');
[$st] = api('training/record', null, ['key' => 'ex:999999:0']);
check($st === 404, 'an unknown record key finds nothing');
api('workouts/delete', ['id' => $hyb]);

/* Output, training analytics, body and food measures */
[$st, $r] = api('workouts/save', ['date' => $today, 'name' => 'Output test', 'duration_min' => 50, 'effort' => 8, 'started_at' => strtotime("$today 06:00"),
    'sets' => [['exercise_id' => $bench, 'reps' => 5, 'weight_kg' => 100, 'rpe' => 9], ['exercise_id' => $bench, 'reps' => 5, 'weight_kg' => 100, 'rpe' => 9], ['exercise_id' => $bench, 'reps' => 12, 'weight_kg' => 60, 'rpe' => 7]]]);
$ow = $r['workout']['id'] ?? 0;
[$st, $r] = api('output', null, ['from' => $yday, 'to' => $today]);
$od = $r['days'][1] ?? [];
$act = array_values(array_filter($od['activities'] ?? [], fn($a) => $a['type'] === 'workout' && $a['id'] === $ow))[0] ?? null;
check($st === 200 && count($r['days']) === 2 && $act && $act['output'] > 0 && $act['output'] <= 21 && $act['muscle'] > 0 && $act['source'] === 'sets' && $od['output'] >= $act['output'] && $r['k'] > 0,
    'Output: a workout without heart rate scores from its sets and effort; the day is at least the workout');
// Calibration: an easy session stays Light even after light weeks; a hard one still scores Hard or more.
require_once __DIR__ . '/../api/lib/daytime.php';
require_once __DIR__ . '/../api/lib/applehealth.php';
require_once __DIR__ . '/../api/lib/output.php';
$pf = ['age' => 40, 'sex' => 'male', 'max_hr' => 180, 'rest_hr' => 58.0, 'hr_meds' => false];
$mk = fn(int $n, int $eff, int $min) => ['id' => 0, 'effort' => $eff, 'duration_min' => $min, 'start' => 9000000, 'end' => 9000000 + $min * 60,
    'sets' => array_fill(0, $n, ['warmup' => 0, 'rpe' => null, 'load_type' => 'external', 'weight_kg' => 13.6, 'reps' => 12, 'exercise_id' => 5, 'muscle' => 'Chest', 'category' => 'Strength'])];
$score = fn(array $w, float $k, ?array $z = null) => output_of(workout_load(1, $w, $pf, [], [], $z ? ['zones' => $z, 'avg_hr' => 100] : null)['load'], $k);
$kLight = output_k(array_fill(0, 30, 25.0)); $kHard = output_k(array_fill(0, 30, 200.0));
check($kLight == 60 && $kHard > 100 && output_k([5.0]) == 60, 'the Output scale widens for hard training but never gets more sensitive after light weeks');
check($score($mk(15, 5, 35), $kLight, [900, 780, 360, 60, 0, 0]) < 10 && $score($mk(10, 5, 20), $kLight) < 7, 'an easy session rated 5 is Light, with or without heart rate');
check($score($mk(24, 9, 70), $kLight, [300, 1200, 1500, 900, 300, 0]) >= 14, 'a long hard session is still Hard or All out');
// A ladder of lifting sessions climbs through every band without skipping one: [effort, minutes, sets, share of best, zone seconds].
$ladder = [[4, 20, 10, .7, [700, 400, 100, 0, 0, 0]], [5, 35, 15, .7, [900, 780, 360, 60, 0, 0]], [6, 50, 15, .8, [700, 1100, 900, 300, 0, 0]], [7, 55, 18, .85, [600, 1200, 1100, 400, 0, 0]],
    [8, 60, 20, .9, [400, 1200, 1300, 600, 100, 0]], [9, 70, 24, .95, [300, 1200, 1500, 900, 300, 0]], [10, 90, 30, 1, [300, 1300, 2000, 1300, 500, 0]]];
$mus = ['Quads', 'Back', 'Chest', 'Shoulders', 'Triceps'];
$steps = array_map(function ($x) use ($pf, $mus) {
    [$eff, $min, $n, $int, $z] = $x;
    $sets = array_map(fn($i) => ['warmup' => 0, 'rpe' => null, 'load_type' => 'external', 'weight_kg' => 80 * $int, 'reps' => 8, 'exercise_id' => 6, 'muscle' => $mus[$i % 5], 'category' => 'Strength'], range(0, $n - 1));
    return output_of(workout_load(1, ['id' => 0, 'effort' => $eff, 'duration_min' => $min, 'start' => 9000000, 'end' => 9000000 + $min * 60, 'sets' => $sets], $pf, [6 => e1rm_kg(80, 8)], [], ['zones' => $z, 'avg_hr' => 100])['load'], 60);
}, $ladder);
$jumps = array_map(fn($i) => $steps[$i] - $steps[$i - 1], range(1, count($steps) - 1));
check(array_map('output_band', $steps) === ['Light', 'Light', 'Moderate', 'Moderate', 'Hard', 'Hard', 'All out'] && min($jumps) > 0 && max($jumps) < 5, 'lifting sessions climb Light, Moderate, Hard, All out with no band skipped');
check($score($mk(10, 5, 120), 60) === $score($mk(10, 5, 60), 60), 'a workout left open without heart rate does not keep scoring');
[$st, $r] = api('output', null, ['from' => $today, 'to' => $yday]);
check($st === 400, 'Output needs a sensible range');
[$st, $r] = api('workouts/summary', null, ['id' => $ow]);
check($st === 200 && $r['working_sets'] === 3 && $r['volume_kg'] == 1720 && $r['srpe'] === 400 && ($r['muscles']['Chest'] ?? 0) == 3 && $r['efforts'][8] === 2 && in_array($r['band'], ['Light', 'Moderate', 'Hard', 'All out'], true),
    'workout summary: sets, weight volume, session load, muscles, effort spread, band');
[$st, $r] = api('training/analytics');
check($st === 200 && isset($r['load']['weeks'], $r['muscles']['list'], $r['next']['ready'], $r['endurance']['easy']) && count($r['load']['days']) === 7 && $r['k'] > 0, 'training analytics: load, muscles, next steps, endurance');
api('workouts/delete', ['id' => $ow]);
[$st] = api('measurements/save', ['kind' => 'grip', 'date' => $yday, 'value' => 50, 'value2' => 52]);
[$st2] = api('measurements/save', ['kind' => 'bm_pushups', 'date' => $yday, 'value' => 34]);
[$st3] = api('measurements/save', ['kind' => 'bm_Bad!', 'date' => $yday, 'value' => 1]);
$g = q_one("SELECT * FROM measurements WHERE user_id = 1 AND kind = 'grip'");
check($st === 200 && $st2 === 200 && $st3 === 400 && (float) $g['value2'] === 52.0, 'grip (both hands) and benchmark tests save; odd kinds are refused');
[, $r] = api('foods/save', ['food' => ['name' => 'Protein bar', 'kcal' => 380, 'protein' => 30, 'carbs' => 35, 'fat' => 12, 'upf' => 1, 'portions' => [['label' => 'bar', 'grams' => 60]]]]);
$bar = $r['food']['id'] ?? 0;
[, $r] = api('foods/save', ['food' => ['name' => 'Oats', 'kcal' => 380, 'protein' => 13, 'carbs' => 66, 'fat' => 7, 'upf' => 0]]);
$oats = $r['food']['id'] ?? 0;
api('diary/add', ['date' => $yday, 'meal' => 'Snacks', 'food' => $bar, 'grams' => 60]);
api('diary/add', ['date' => $yday, 'meal' => 'Breakfast', 'food' => $oats, 'grams' => 60]);
[$st, $r] = api('food/processing');
$day = array_values(array_filter($r['days'], fn($d) => $d['date'] === $yday))[0] ?? null;
check($st === 200 && $day && $day['share'] === 50 && ($r['top'][0]['name'] ?? '') === 'Protein bar', 'ultra-processed share by day, from foods marked or scanned, with top contributors');
[, $r] = api('foods/save', ['food' => ['name' => 'Bar and oats', 'source' => 'recipe', 'kcal' => 380, 'recipe' => ['servings' => 1, 'ingredients' => [['food_id' => $bar, 'grams' => 50], ['food_id' => $oats, 'grams' => 150]]]]]);
check(abs(($r['food']['upf'] ?? -1) - 0.25) < 0.01, 'a recipe is ultra-processed by the calorie share of its ingredients');

/* WHOOP switched off and Apple Health on (the setup before December 7): nothing reads from WHOOP, its routes are gone */
$cfgOff = $cfg; $cfgOff['whoop']['enabled'] = false; $cfgOff['apple_health']['enabled'] = true;
file_put_contents("$tmp.php", '<?php return ' . var_export($cfgOff, true) . ';');
clearstatcache(); usleep(2200000); // let the server see the new file (opcache rechecks timestamps every 2 seconds)
[$st, $r] = api('summary', null, ['from' => $yday, 'to' => $today]);
check($st === 200 && $r['whoop']['enabled'] === false && $r['days'][1]['whoop'] === null && array_key_exists('ah', $r['days'][1]), 'WHOOP off: summary has no WHOOP data, Apple Health slot instead');
[$st] = api('whoop/status');
[$st2] = api('whoop/sync', []);
check($st === 404 && $st2 === 404, 'WHOOP off: its routes answer 404');
[$st, $r] = api('cardio', null, ['from' => $yday, 'to' => $today]);
check($st === 200 && !array_filter($r['sessions'], fn($s) => $s['source'] === 'whoop'), 'WHOOP off: no WHOOP workouts in cardio');
[$st, $r] = api('habits', null, ['date' => $today]);
check($st === 200 && !array_filter($r['habits'], fn($x) => $x['kind'] === 'sleep'), 'WHOOP off: the sleep habit is hidden');

/* Apple Health through the Shortcut */
[$st, $r] = api('sync/key', []);
$hkey = $r['key'] ?? '';
$d2 = date('M j, Y', strtotime('-2 days')); $d1 = date('M j, Y', strtotime('-1 day')); $d0 = date('M j, Y');
$hrTimes = []; $hrVals = [];
for ($i = 0; $i < 40; $i++) { $hrTimes[] = date('M j, Y \a\t g:i', strtotime("$yday 07:00 +$i minutes")) . "\u{202F}" . date('A', strtotime("$yday 07:00 +$i minutes")); $hrVals[] = 120 + ($i % 5); }
$hrTimes[] = $hrTimes[0]; $hrVals[] = 130; // two readings in one minute average out
[$st, $r] = api('sync/health', ['key' => $hkey,
    'steps' => "9120\n10450\n4210", 'steps_dates' => "$d2 at 12:00 AM\n$d1 at 12:00 AM\n$d0 at 12:00 AM",
    'active_kcal' => "510 kcal\n620\n200", 'active_kcal_dates' => "$d2\n$d1\n$d0",
    'exercise_min' => [34, 41, 12], 'exercise_min_dates' => [$d2, $d1, $d0],
    'rhr' => "54\n56", 'rhr_dates' => "$d1\n$d0",
    'vo2' => '45.6', 'vo2_dates' => $d1,
    'hr' => implode("\n", $hrVals), 'hr_dates' => implode("\n", $hrTimes)], [], ['anonymous' => true]);
check($st === 200 && $r['days'] === 3 && $r['heart_rate_minutes'] === 40, 'Apple Health sync saves daily numbers and heart rate by the minute');
$row = q_one('SELECT * FROM health_daily WHERE user_id = 1 AND date = ?', [$yday]);
check((int) $row['steps'] === 10450 && (float) $row['active_kcal'] == 620 && (float) $row['exercise_min'] == 41 && (float) $row['rhr'] == 54 && (float) $row['vo2max'] == 45.6, 'Apple Health values land on the right days');
check((int) q_val('SELECT bpm FROM hr_minutes WHERE user_id = 1 AND ts = ?', [strtotime("$yday 07:00")]) === 125, 'heart rate readings in the same minute are averaged');
[$st, $r] = api('sync/health', ['key' => $hkey, 'steps' => '4800', 'steps_dates' => "$d0 at 12:00 AM"], [], ['anonymous' => true]);
check($st === 200 && (int) q_val('SELECT steps FROM health_daily WHERE user_id = 1 AND date = ?', [$today]) === 4800, 'a later sync replaces the day, not adds to it');
// What the ready-made Farrell Health shortcut sends: ISO dates with an offset, numbers with thousands separators.
$iso = fn($d) => date('Y-m-d\TH:i:sP', strtotime("$d 00:00"));
[$st, $r] = api('sync/health', ['key' => $hkey, 'steps' => "10,450\n4,800", 'steps_dates' => $iso($yday) . "\n" . $iso($today)], [], ['anonymous' => true]);
check($st === 200 && (int) q_val('SELECT steps FROM health_daily WHERE user_id = 1 AND date = ?', [$yday]) === 10450
    && (int) q_val('SELECT steps FROM health_daily WHERE user_id = 1 AND date = ?', [$today]) === 4800, 'the ready-made shortcut format: ISO dates and "10,450"');
[$st, $r] = api('sync/health', ['key' => $hkey, 'steps' => "0\n4,800", 'steps_dates' => $iso($yday) . "\n" . $iso($today),
    'hr' => "0\n0", 'hr_dates' => $iso($yday) . "\n" . $iso($today)], [], ['anonymous' => true]);
check($st === 200 && (int) q_val('SELECT steps FROM health_daily WHERE user_id = 1 AND date = ?', [$yday]) === 10450, 'filler zeros (Fill Missing) never overwrite a real day');
[$st] = api('sync/health', ['key' => 'ffs_wrong', 'steps' => '1'], [], ['anonymous' => true]);
[$st2] = api('sync/health', ['key' => $hkey], [], ['anonymous' => true]);
check($st === 401 && $st2 === 400, 'Apple Health sync needs the key and something to save');
[$st, $r] = api('summary', null, ['from' => $yday, 'to' => $today]);
check($st === 200 && $r['days'][0]['ah']['steps'] === 10450 && $r['days'][1]['ah']['rhr'] == 56 && $r['health_sync_at'] > 0, 'summary carries Apple Health by day');
[$st, $r] = api('habits', null, ['date' => $yday]);
$stepsHabit = array_values(array_filter($r['habits'], fn($x) => $x['kind'] === 'steps'))[0] ?? null;
check($stepsHabit && $stepsHabit['done'] && $stepsHabit['source'] === 'health', 'the steps habit checks itself from Apple Health');
[$st, $r] = api('health/sync/status');
check($st === 200 && $r['has_key'] && $r['days'] >= 3 && $r['hr_minutes'] === 40 && str_contains($r['endpoint'], 'sync/health'), 'Apple Health sync status');
[$st, $r] = api('sync/health', ['key' => $hkey, 'weight' => '190.4', 'unit' => 'lb', 'date' => $d0], [], ['anonymous' => true]);
check($st === 200 && abs((float) q_val("SELECT weight_kg FROM weights WHERE user_id = 1 AND date = ?", [$today]) - 86.36) < 0.05, 'the Apple Health Shortcut can send a weigh-in too');
[$st, $r] = api('settings', ['step_floor' => 9100, 'max_hr' => 400, 'health' => ['rhr' => false]]);
check($st === 200 && $r['settings']['step_floor'] === 9000 && $r['settings']['max_hr'] === 230 && $r['settings']['health']['rhr'] === false && $r['settings']['health']['steps'] === true, 'step floor rounds to 500, max heart rate clamped, health switches saved');
api('settings', ['step_floor' => null, 'health' => ['rhr' => true]]);

/* Circuits: each move's reps in every round saved as sets, one weight and the equipment, history across sessions */
[, $ex1] = api('exercises/save', ['name' => 'Circuit halo', 'muscle' => 'Shoulders', 'equipment' => 'Kettlebell', 'category' => 'Strength', 'load_type' => 'external', 'measures' => ['reps']]);
[, $ex2] = api('exercises/save', ['name' => 'Circuit curl', 'muscle' => 'Biceps', 'equipment' => 'Kettlebell', 'category' => 'Strength', 'load_type' => 'external', 'measures' => ['reps']]);
$h1 = $ex1['exercise']['id']; $c1 = $ex2['exercise']['id'];
[$st, $rt] = api('routines/save', ['name' => 'Upper Body Circuit', 'exercise_ids' => [], 'blocks' => [['format' => 'intervals', 'name' => 'Upper Body Circuit', 'rounds' => 3, 'work_s' => 60, 'rest_s' => 15,
    'track' => 'per_move', 'equipment' => 'Kettlebell', 'load_kg' => 15.88, 'same_load' => true, 'items' => [['exercise_id' => $h1, 'name' => 'Circuit halo'], ['exercise_id' => $c1, 'name' => 'Circuit curl']]],
    ['format' => 'nonsense', 'items' => [['exercise_id' => $h1]]]]]);
$cb = $rt['routine']['blocks'][0] ?? [];
check($st === 200 && count($rt['routine']['blocks']) === 1 && preg_match('/^[a-f0-9]{12}$/', $cb['cid'] ?? '') && $cb['equipment'] === 'Kettlebell' && $cb['load_kg'] == 15.88 && count($cb['items']) === 2,
    'a routine saves its circuit with a stable id, one weight, equipment and moves');
[, $rt2] = api('routines/save', ['id' => $rt['routine']['id'], 'name' => 'Upper Body Circuit', 'exercise_ids' => [], 'blocks' => [$cb]]);
check(($rt2['routine']['blocks'][0]['cid'] ?? '') === $cb['cid'], "re-saving keeps the circuit's id, so its history stays together");
$cid = $cb['cid'];
$circSets = function (array $grid, float $kg, string $equip) use ($h1, $c1) {
    $out = [];
    foreach ($grid as $r => [$a, $b]) {
        $out[] = ['exercise_id' => $h1, 'reps' => $a, 'weight_kg' => $kg, 'block' => 'A', 'round_no' => $r + 1, 'equipment' => $equip];
        $out[] = ['exercise_id' => $c1, 'reps' => $b, 'weight_kg' => $kg, 'block' => 'A', 'round_no' => $r + 1, 'equipment' => $equip];
    }
    return $out;
};
$blk = fn() => [['label' => 'A', 'format' => 'intervals', 'rounds' => 3, 'work_s' => 60, 'rest_s' => 15, 'cid' => $cid, 'name' => 'Upper Body Circuit', 'track' => 'per_move',
    'equipment' => 'Kettlebell', 'load_kg' => 15.88, 'items' => [['exercise_id' => $h1, 'name' => 'Circuit halo', 'unit' => 'reps'], ['exercise_id' => $c1, 'name' => 'Circuit curl', 'unit' => 'reps']]]];
[$st, $w1] = api('workouts/save', ['date' => date('Y-m-d', strtotime('-2 days')), 'name' => 'Upper Body Circuit', 'sets' => $circSets([[11, 12], [10, 11], [10, 10]], 15.88, 'Kettlebell'), 'blocks' => $blk()]);
[$st2, $w2] = api('workouts/save', ['date' => $yday, 'name' => 'Upper Body Circuit', 'sets' => array_merge($circSets([[12, 13], [12, 12], [11, 11]], 15.88, 'Kettlebell'),
    [['exercise_id' => $c1, 'reps' => 5, 'weight_kg' => 30, 'block' => null, 'equipment' => 'Nonsense gear']]), 'blocks' => $blk()]);
$saved = $w2['workout'];
$roundSet = array_values(array_filter($saved['sets'], fn($x) => $x['round_no'] === 2 && $x['exercise_id'] === $h1))[0] ?? null;
$straight = array_values(array_filter($saved['sets'], fn($x) => $x['round_no'] === null))[0] ?? null;
check($st === 200 && $st2 === 200 && $roundSet && $roundSet['reps'] === 12 && $roundSet['equipment'] === 'Kettlebell' && $roundSet['block'] === 'A'
    && $straight && $straight['equipment'] === null && ($saved['blocks'][0]['cid'] ?? '') === $cid && count($saved['blocks'][0]['items'] ?? []) === 2,
    'circuit rounds save as sets with their round and equipment; unknown equipment is dropped');
check($saved['volume_kg'] > 15.88 * 70, 'circuit rounds count toward volume');
[$st, $ch] = api('circuits/history', null, ['cid' => $cid]);
$s0 = $ch['sessions'][0] ?? [];
check($st === 200 && count($ch['sessions']) === 2 && $s0['date'] === $yday && $s0['grid'] == [[12, 13], [12, 12], [11, 11]] && $s0['round_totals'] == [25, 24, 22] && $s0['total'] == 71
    && $ch['sessions'][1]['total'] == 64 && $s0['equipment'] === 'Kettlebell' && $s0['load_kg'] == 15.88, 'circuit history rebuilds each session\'s rounds grid and totals, newest first');
check(count($ch['bests']) === 1 && $ch['bests'][0]['total'] == 71 && $ch['bests'][0]['sessions'] === 2, 'best total per equipment and weight');
[$st, $tsr] = api('routines/save', ['name' => 'Timed sets', 'exercise_ids' => [$h1, $c1], 'plan' => [['sets' => [['weight_kg' => null, 'reps' => null]], 'timer' => ['work_s' => 40, 'rest_s' => 0]], ['sets' => [['weight_kg' => 20, 'reps' => 8]], 'timer' => ['work_s' => 'x']]]]);
$tsp = $tsr['routine']['plan'] ?? [];
check($st === 200 && $tsp[0]['timer'] === ['work_s' => 40, 'rest_s' => 0] && count($tsp[0]['sets']) === 1 && !isset($tsp[1]['timer']) && !isset(api('routines/save', ['id' => $tsr['routine']['id'], 'name' => 'Timed sets', 'exercise_ids' => [$h1], 'plan' => [['sets' => [['reps' => 8]]]]])[1]['routine']['plan'][0]['timer']), 'a routine exercise keeps its time per set, and loses it when turned off');
api('routines/delete', ['id' => $tsr['routine']['id']]);
// Time per move: its timings survive a routine and a workout, and its totals don't mix with the other formats.
$tm = ['format' => 'stations', 'name' => 'Timed moves', 'rounds' => 2, 'work_s' => 60, 'move_rest_s' => 10, 'rest_s' => 30, 'cid' => 'timedmoves01', 'track' => 'per_move', 'equipment' => 'Kettlebell', 'load_kg' => 15.88,
    'items' => [['exercise_id' => $h1, 'name' => 'Circuit halo'], ['exercise_id' => $c1, 'name' => 'Circuit curl', 'work_s' => 45]]];
[$st, $trt] = api('routines/save', ['name' => 'Timed moves', 'exercise_ids' => [], 'blocks' => [$tm]]);
$tb = $trt['routine']['blocks'][0] ?? [];
check($st === 200 && ($tb['format'] ?? '') === 'stations' && $tb['move_rest_s'] === 10 && $tb['work_s'] === 60 && !isset($tb['items'][0]['work_s']) && $tb['items'][1]['work_s'] === 45, 'a routine keeps a time-per-move circuit, with a move\'s own time');
api('routines/delete', ['id' => $trt['routine']['id']]);
$twIds = [];
foreach ([['format' => 'intervals'] + $tm, $tm] as $k => $tbk) { [, $x] = api('workouts/save', ['date' => $yday, 'name' => 'Timed', 'sets' => $circSets($k ? [[9, 8]] : [[20, 20]], 15.88, 'Kettlebell'), 'blocks' => [['label' => 'A'] + $tbk]]); $twIds[] = $x['workout']['id']; }
[, $th] = api('circuits/history', null, ['cid' => 'timedmoves01']);
check(count($th['bests']) === 2 && $th['sessions'][0]['format'] === 'stations' && $th['sessions'][0]['move_rest_s'] === 10 && $th['sessions'][0]['total'] == 17, 'time-per-move totals keep their own best');
foreach ($twIds as $x) api('workouts/delete', ['id' => $x]);
[, $bad] = api('circuits/history', null, ['cid' => "x' OR 1=1"]);
check($bad['sessions'] === [], 'a malformed circuit id finds nothing');
[, $stats] = api('training/stats');
$curl = array_values(array_filter($stats['exercises'] ?? $stats['lifts'] ?? [], fn($x) => ($x['exercise_id'] ?? 0) === $c1))[0] ?? null;
check($curl && abs(($curl['best_e1rm_kg'] ?? 0) - 30 * (1 + 5 / 30)) < 0.01, "estimated max comes from the straight set, not the circuit rounds");
[, $recs] = api('training/records');
$cr = array_values(array_filter($recs['records'], fn($r) => $r['filter'] === 'Circuits' && $r['exercise_id'] === $c1))[0] ?? null;
check($cr && $cr['value']['v'] === 13 && $cr['value']['kg'] == 15.88 && $cr['value']['equipment'] === 'Kettlebell' && in_array('Circuits', $recs['filters'], true),
    'records: most reps in a circuit round, with weight and equipment');
[, $hh] = api('exercises/history', null, ['id' => $h1]);
check(($hh['history'][0]['circuit']['cid'] ?? '') === $cid && $hh['history'][0]['sets'][0]['round_no'] === 1 && $hh['history'][0]['sets'][0]['equipment'] === 'Kettlebell',
    "a move's history shows its circuit rounds, with the circuit and equipment");

/* Release: undo, usual foods, meal summary, lifting days, training blocks */
[, $add] = api('diary/add', ['date' => $today, 'meal' => 'Dinner', 'quick' => ['name' => 'Undo me', 'kcal' => 420, 'protein' => 30]]);
[$st, $del] = api('diary/delete', ['id' => $add['entry']['id']]);
check($st === 200 && ($del['deleted']['name'] ?? '') === 'Undo me' && !isset($del['deleted']['user_id']), 'deleting a diary entry returns it for Undo');
[$st, $res] = api('diary/restore', ['entry' => $del['deleted'] + ['user_id' => 999]]);
check($st === 200 && $res['entry']['name'] === 'Undo me' && (int) q_val('SELECT user_id FROM diary_entries WHERE id = ?', [$res['entry']['id']]) === 1
    && (float) $res['entry']['kcal'] === 420.0, 'Undo puts the entry back, for you only');
[, $ml] = api('diary/meals', null, ['date' => $yday]);
check(($ml['meals']['Breakfast']['count'] ?? 0) >= 1 && is_array($ml['meals']['Breakfast']['names']), "the day's meals are summarised for Same as yesterday");
[, $rec] = api('foods/mine', null, ['sort' => 'recent', 'meal' => 'Breakfast']);
check(isset($rec['foods'][0]['meal_count']) && $rec['foods'][0]['meal_count'] >= ($rec['foods'][1]['meal_count'] ?? 0), 'recent foods sort by how often they are eaten at that meal');
[, $sum] = api('summary', null, ['from' => $yday, 'to' => $today]);
check(is_array($sum['lift_days']), 'the summary lists lifting days');
[$st, $s2] = api('settings', ['day_targets' => ['on' => true, 'shift' => 9000]]);
[, $sum] = api('summary', null, ['from' => $yday, 'to' => $today]);
check($sum['settings']['day_targets']['on'] === true && $sum['settings']['day_targets']['shift'] === 600, 'lifting-day target shift is saved and capped');
$rid = (int) q_val('SELECT id FROM routines WHERE user_id = 1 ORDER BY id DESC LIMIT 1');
$mon = date('Y-m-d', strtotime('monday this week', strtotime($today . ' 12:00')));
$start = date('Y-m-d', strtotime("$mon 12:00 -14 days"));
[$st, $bl] = api('blocks/save', ['name' => 'Test block', 'start_date' => $start, 'weeks' => 5, 'deload' => 'last', 'deload_style' => 'both', 'add_pct' => 2.5, 'add_sets' => 1, 'routine_ids' => [$rid, 999999]]);
check($st === 200 && $bl['active']['now']['week'] === 3 && $bl['active']['now']['phase'] === 'build' && abs($bl['active']['now']['weight_pct'] - 5.0) < 0.01
    && $bl['active']['now']['extra_sets'] === 2 && $bl['active']['routine_ids'] === [$rid], 'a block knows its week, phase and progression; only your routines are kept');
check(count($bl['active']['plan']) === 5 && $bl['active']['plan'][3]['phase'] === 'peak' && $bl['active']['plan'][4]['phase'] === 'deload'
    && $bl['active']['plan'][4]['weight_pct'] == -10 && $bl['active']['plan'][4]['set_factor'] == 0.6, 'week 4 is the peak and week 5 the deload');
[$st] = api('blocks/save', ['name' => 'Bad', 'start_date' => $today, 'weeks' => 30]);
check($st === 400, 'a block over 12 weeks is refused');
[, $bl] = api('blocks/deload_now', []);
check($bl['active']['now']['phase'] === 'deload' && $bl['active']['now']['set_factor'] == 0.6, 'deload now switches the current week to a deload');
[, $bl] = api('blocks/end', ['id' => $bl['active']['id']]);
check($bl['active'] === null, 'ending a block stops it');

/* Goals, challenges, streaks, passes, milestones */
require_once __DIR__ . '/../api/lib/game.php';
$W = fn(int $i, int $met, int $total = 5, int $need = 4) => ['week' => date('Y-m-d', strtotime("2026-01-05 +" . (7 * $i) . " days")), 'met' => $met, 'total' => $total, 'needed' => $need];
$st = game_streak([$W(0, 4), $W(1, 4), $W(2, 4), $W(3, 4), $W(4, 4), $W(5, 4)]);
check($st['streak'] === 6 && $st['passes'] === 1 && $st['next_run_at'] === 10, 'six counted weeks in a row earn a pass');
$st = game_streak([$W(0, 5), $W(1, 2), $W(2, 4)]);
check($st['streak'] === 2 && $st['passes'] === 0 && $st['marks'][$W(1, 0)['week']] === 'pass', 'a perfect week earns a pass that covers the next miss');
$st = game_streak([$W(0, 4), $W(1, 2), $W(2, 4)]);
check($st['streak'] === 2 && $st['marks'][$W(1, 0)['week']] === 'comeback', 'a miss with no pass is repaired by a counted week after it');
$st = game_streak([$W(0, 4), $W(1, 4), $W(2, 2), $W(3, 1), $W(4, 4)]);
check($st['streak'] === 1 && $st['marks'][$W(2, 0)['week']] === 'missed', 'two misses in a row end the streak');
$st = game_streak([$W(0, 5), $W(1, 5), $W(2, 5), $W(3, 2), $W(4, 2), $W(5, 4)]);
check($st['passes'] <= 2 && $st['marks'][$W(3, 0)['week']] === 'pass' && $st['marks'][$W(4, 0)['week']] === 'comeback', 'at most 2 passes, never two pass weeks in a row');
$monday = date('Y-m-d', strtotime('monday this week', strtotime("$today 12:00")));
[$st, $g] = api('game/save', ['kind' => 'challenge', 'metric' => 'logged_days', 'name' => 'Log 2 days a week', 'per_week' => 2, 'start_date' => date('Y-m-d', strtotime("$monday -21 days"))]);
check($st === 200 && count($g['challenges']) === 1 && $g['state']['week']['total'] === 1, 'a challenge is saved and this week is measured');
check((int) q_val('SELECT COUNT(*) FROM game_weeks WHERE user_id = 1') === 3, 'past weeks are stored once');
[$st] = api('game/save', ['kind' => 'challenge', 'metric' => 'bogus', 'name' => 'x']);
check($st === 400, 'an unknown challenge measure is refused');
[$st] = api('game/save', ['kind' => 'goal', 'metric' => 'lift', 'ref' => 999999, 'name' => 'x', 'target' => 100, 'end_date' => date('Y-m-d', strtotime('+60 days'))]);
check($st === 400, "a lift goal needs one of your exercises");
[$st, $g] = api('game/save', ['kind' => 'goal', 'metric' => 'weight', 'name' => 'Weight 80 kg', 'target' => 80, 'end_date' => date('Y-m-d', strtotime('+60 days'))]);
$goal = $g['goals'][0] ?? null;
check($st === 200 && $goal && $goal['name'] === 'Weight 80 kg' && in_array($goal['state'], ['ahead', 'on_pace', 'behind', 'waiting', 'hit'], true) && is_array($goal['series']), 'a weight goal reports progress and pace');
[$st] = api('game/save', ['kind' => 'goal', 'metric' => 'weight', 'name' => 'Bad', 'target' => 80, 'start_date' => $today, 'end_date' => $yday]);
check($st === 400, 'a goal must end after it starts');
[, $ms] = api('milestones');
$keys = array_column($ms['milestones'], 'key');
check(in_array('workouts_10', $keys, true) && in_array('streak_4', $keys, true) && isset($ms['milestones'][0]['pct']), 'milestones list progress toward each');
[, $ms2] = api('milestones');
check($ms2['new'] === [], 'a milestone is only new once');
[, $g] = api('game/delete', ['id' => $goal['id']]);
check(!array_filter($g['goals'], fn($x) => $x['id'] === $goal['id']), 'a goal can be deleted');

/* Reviews */
[$st, $rv] = api('review', null, ['from' => date('Y-m-d', strtotime('-30 days')), 'to' => $today]);
check($st === 200 && isset($rv['training']['workouts'], $rv['prev_training']['workouts'], $rv['bp'], $rv['weeks']) && is_array($rv['top_foods']), 'a month review has training, previous month, health and challenge weeks');
[$st, $rv] = api('review', null, ['from' => date('Y-m-d', strtotime('-364 days')), 'to' => $today]);
check($st === 200 && is_array($rv['lifts']), 'a year review lists strength gains');
[$st] = api('review', null, ['from' => $today, 'to' => $yday]);
check($st === 400, 'a review period must not end before it starts');

/* Schedule end dates */
[$st, $sc] = api('schedule/save', ['kind' => 'cardio', 'repeat' => 'weekly', 'weekdays' => [1, 3], 'activity' => 'Run', 'start_date' => '2026-01-05', 'end_date' => '2026-01-25']);
check($st === 200, 'a schedule can have an end date');
$row = q_one("SELECT end_date FROM workout_schedule WHERE user_id = 1 AND start_date = '2026-01-05' ORDER BY id DESC LIMIT 1");
check(($row['end_date'] ?? null) === '2026-01-25', 'the end date is saved');
$occ = schedule_occurrences(array_values(array_filter(schedule_rows(1), fn($r) => $r['start_date'] === '2026-01-05')), '2026-01-01', '2026-02-28');
check(count($occ) === 6 && max(array_column($occ, 'date')) <= '2026-01-25', 'no sessions are planned after the end date');
[$st] = api('schedule/save', ['kind' => 'cardio', 'repeat' => 'weekly', 'weekdays' => [1], 'activity' => 'Run', 'start_date' => '2026-02-05', 'end_date' => '2026-02-01']);
check($st === 400, 'an end date before the start is refused');

/* Calendar view and the calendar subscription link */
$future = date('Y-m-d', strtotime('+3 days'));
[$st, $cs] = api('schedule/save', ['kind' => 'cardio', 'repeat' => 'weekly', 'weekdays' => [(int) date('w', strtotime("$future 12:00"))], 'activity' => 'Bike', 'title' => 'Zone 2 ride', 'detail' => 'easy', 'duration_min' => 50, 'start_date' => $today, 'time' => '07:00']);
$calId = (int) q_val("SELECT id FROM workout_schedule WHERE user_id = 1 AND title = 'Zone 2 ride' ORDER BY id DESC LIMIT 1");
api('schedule/exception', ['id' => $calId, 'date' => date('Y-m-d', strtotime("$future 12:00 +7 days")), 'action' => 'skip']);
$extra = db_insert('workouts', ['user_id' => 1, 'date' => $yday, 'name' => 'Unplanned pump', 'duration_min' => 40, 'created_at' => time()]);
[$st, $cal] = api('schedule', null, ['from' => $yday, 'to' => date('Y-m-d', strtotime('+20 days')), 'calendar' => 1]);
$mine = array_values(array_filter($cal['occurrences'] ?? [], fn($o) => $o['schedule_id'] === $calId));
check($st === 200 && count(array_filter($mine, fn($o) => $o['skipped'])) === 1 && count(array_filter($mine, fn($o) => !$o['skipped'])) >= 2, 'calendar mode keeps skipped dates, marked');
check((bool) array_filter($cal['logged'] ?? [], fn($l) => $l['id'] === $extra && $l['kind'] === 'strength' && $l['min'] === 40), 'calendar mode lists what was logged without a plan');
[, $plain] = api('schedule', null, ['from' => $yday, 'to' => date('Y-m-d', strtotime('+20 days'))]);
check(!array_filter($plain['occurrences'], fn($o) => $o['skipped']) && !isset($plain['logged']), 'the normal schedule still leaves skipped dates out');
[$st, $cl] = api('calendar/link');
check($st === 200 && $cl['on'] === false && $cl['url'] === null, 'the calendar link starts off');
[$st] = api('calendar/link/save', ['options' => ['cardio' => false]]);
check($st === 400, 'options need the link on first');
[$st, $cl] = api('calendar/link/save', ['on' => true]);
check($st === 200 && $cl['on'] && preg_match('/r=calendar\/feed&t=[a-f0-9]{40}$/', $cl['url']), 'turning it on makes a private link');
$tok = substr($cl['url'], -40);
[$st, $ics, $type] = api('calendar/feed', null, ['t' => $tok], ['anonymous' => true, 'headers' => [], 'raw' => true]);
check($st === 200 && str_starts_with((string) $type, 'text/calendar') && str_starts_with($ics, "BEGIN:VCALENDAR\r\n") && str_ends_with($ics, "END:VCALENDAR\r\n"), 'the feed is an iCalendar file, no sign-in needed');
check(str_contains($ics, 'SUMMARY:Zone 2 ride\, easy') && str_contains($ics, 'DTSTART:' . gmdate('Ymd\THis\Z', strtotime("$future 07:00"))) && str_contains($ics, 'DTEND:' . gmdate('Ymd\THis\Z', strtotime("$future 07:50"))), 'planned sessions are in it with their time and length');
check(!str_contains($ics, 'ff-s' . $calId . '-' . date('Ymd', strtotime("$future 12:00 +7 days"))), 'skipped dates are left out');
check(str_contains($ics, 'SUMMARY:✓ Unplanned pump'), 'past workouts show as done');
check(!array_filter(explode("\r\n", $ics), fn($l) => strlen($l) > 75), 'lines are folded at 75 octets');
check(substr_count($ics, 'BEGIN:VEVENT') === substr_count($ics, 'END:VEVENT') && preg_match_all('/^UID:/m', $ics) === substr_count($ics, 'BEGIN:VEVENT'), 'every event has a UID');
[$st, $cl] = api('calendar/link/save', ['options' => ['cardio' => false, 'past' => false]]);
[, $ics2] = api('calendar/feed', null, ['t' => $tok], ['anonymous' => true, 'headers' => [], 'raw' => true]);
check($cl['options']['cardio'] === false && !str_contains($ics2, 'Zone 2 ride') && !str_contains($ics2, 'Unplanned pump'), 'what goes in follows the options');
[$st, $cl2] = api('calendar/link/reset', []);
[$st1] = api('calendar/feed', null, ['t' => $tok], ['anonymous' => true, 'headers' => [], 'raw' => true]);
[$st2] = api('calendar/feed', null, ['t' => substr($cl2['url'], -40)], ['anonymous' => true, 'headers' => [], 'raw' => true]);
check($cl2['url'] !== $cl['url'] && $st1 === 404 && $st2 === 200 && $cl2['options']['cardio'] === false, 'a new link stops the old one and keeps the options');
[$st, $cl3] = api('calendar/link/save', ['on' => false]);
[$st3] = api('calendar/feed', null, ['t' => substr($cl2['url'], -40)], ['anonymous' => true, 'headers' => [], 'raw' => true]);
check($cl3['on'] === false && $st3 === 404, 'turning it off stops the link');
[$st4] = api('calendar/feed', null, ['t' => 'nope'], ['anonymous' => true, 'headers' => [], 'raw' => true]);
check($st4 === 404, 'a made-up link finds nothing');
q('DELETE FROM workouts WHERE id = ?', [$extra]);
q('DELETE FROM workout_schedule WHERE id = ?', [$calId]);
require_once __DIR__ . '/../api/lib/calendar.php';
check(ics_text("a,b;c\nd\\") === 'a\,b\;c\nd\\\\' && ics_line(str_repeat('é', 50)) === substr(str_repeat('é', 37), 0) . "\r\n " . str_repeat('é', 13) . "\r\n", 'calendar text is escaped and folded on character edges');

/* Length of a scheduled session */
$rtn = (int) q_val('SELECT id FROM routines WHERE user_id = 1 ORDER BY id LIMIT 1');
$rname = q_val('SELECT name FROM routines WHERE id = ?', [$rtn]);
foreach ([50, 54, 58] as $i => $mins) db_insert('workouts', ['user_id' => 1, 'date' => date('Y-m-d', strtotime("-" . (40 + $i) . " days")), 'name' => $rname, 'duration_min' => $mins, 'created_at' => time()]);
[$st, $len] = api('schedule/lengths');
check($st === 200 && $len['strength'][$rtn] === 55 && $len['cardio'] === 45, 'a new strength session defaults to your recent average for that routine, to 5 minutes');
[$st, $r] = api('schedule/save', ['kind' => 'strength', 'ref_id' => $rtn, 'repeat' => 'once', 'start_date' => date('Y-m-d', strtotime('+5 days')), 'time' => '18:00']);
check($st === 200 && (int) q_val('SELECT duration_min FROM workout_schedule WHERE id = ?', [$r['id']]) === 55, 'saved without a length, it takes the default');
[$st, $r] = api('schedule/save', ['id' => $r['id'], 'kind' => 'strength', 'ref_id' => $rtn, 'repeat' => 'once', 'start_date' => date('Y-m-d', strtotime('+5 days')), 'time' => '18:00', 'duration_min' => 75]);
$o = array_values(array_filter($r['occurrences'], fn($o) => $o['schedule_id'] === $r['id']));
check((int) q_val('SELECT duration_min FROM workout_schedule WHERE id = ?', [$r['id']]) === 75 && ($o[0]['duration_min'] ?? null) === 75, 'your own length is kept and comes back with each date');
q('UPDATE workout_schedule SET duration_min = NULL WHERE id = ?', [$r['id']]);
q("UPDATE meta SET v = '15' WHERE k = 'schema_version'");
api('schedule');
check((int) q_val('SELECT duration_min FROM workout_schedule WHERE id = ?', [$r['id']]) === 55, 'upgrading fills in lengths for sessions already scheduled');
q('DELETE FROM workout_schedule WHERE id = ?', [$r['id']]);

/* Fasting */
require_once __DIR__ . '/../api/lib/fasting.php';
q('DELETE FROM fasts WHERE user_id = 1');
$now = time();
[$st, $fz] = api('fasting');
check($st === 200 && $fz['current'] === null && $fz['settings']['plan'] === '16:8' && count($fz['days']) === 7, 'fasting starts empty with the 16:8 plan');
[$st, $r] = api('fasting/start', ['plan' => '18:6', 'start_at' => $now - 3 * 3600]);
check($st === 200 && $r['fast']['open'] && $r['fast']['target_min'] === 1080 && abs($r['fast']['minutes'] - 180) <= 1, 'start a fast earlier, on a preset');
[$st] = api('fasting/start', []);
check($st === 400, 'only one fast runs at a time');
[, $fz] = api('fasting');
check($fz['settings']['plan'] === '18:6' && $fz['current']['id'] === $r['fast']['id'], 'starting a plan makes it the usual one');
// Food with calories while fasting asks; black coffee doesn't.
[$st, $d] = api('diary/add', ['date' => $today, 'meal' => 'Breakfast', 'quick' => ['name' => 'Black coffee', 'kcal' => 2]]);
check($st === 200 && !isset($d['fasting_prompt']), 'a 2 kcal coffee doesn’t ask to end the fast');
[$st, $d] = api('diary/add', ['date' => $today, 'meal' => 'Breakfast', 'quick' => ['name' => 'Eggs', 'kcal' => 210]]);
check($st === 200 && ($d['fasting_prompt']['id'] ?? 0) === $r['fast']['id'] && $d['fasting_prompt']['kcal'] == 210, 'logging food while fasting asks whether to end it');
[$st, $d] = api('diary/add', ['date' => $yday, 'meal' => 'Breakfast', 'quick' => ['name' => 'Late entry', 'kcal' => 300]]);
check(!isset($d['fasting_prompt']), 'food for another day doesn’t ask');
q("DELETE FROM diary_entries WHERE user_id = 1 AND name IN ('Black coffee', 'Eggs', 'Late entry')");
[$st, $e] = api('fasting/end', ['end_at' => $now - 3 * 3600 - 60]);
check($st === 400, 'a fast can’t end before it started');
[$st, $e] = api('fasting/end', []);
check($st === 200 && !$e['fast']['open'] && !$e['fast']['met'] && is_array($e['goals_done']), 'end a fast early: saved, short of its goal');
// Past fasts by hand, overlap and edits.
$s1 = strtotime("$yday 20:00") - 86400; $e1 = $s1 + 17 * 3600;
[$st, $p] = api('fasting/save', ['start_at' => $s1, 'end_at' => $e1, 'plan' => '16:8', 'note' => 'Travel day']);
check($st === 200 && $p['fast']['source'] === 'manual' && $p['fast']['minutes'] === 1020 && $p['fast']['met'] && $p['fast']['note'] === 'Travel day', 'add a past fast with start and end');
[$st] = api('fasting/save', ['start_at' => $s1 + 3600, 'end_at' => $e1 + 3600, 'plan' => '16:8']);
check($st === 400, 'past fasts can’t overlap');
[$st] = api('fasting/save', ['start_at' => $now - 3600, 'end_at' => $now + 7200, 'plan' => '16:8']);
check($st === 400, 'a past fast can’t end in the future');
[$st, $p2] = api('fasting/save', ['id' => $p['fast']['id'], 'start_at' => $s1, 'end_at' => $e1 - 2 * 3600]);
check($st === 200 && $p2['fast']['minutes'] === 900 && !$p2['fast']['met'], 'change a past fast');
[$st, $cu] = api('fasting/save', ['start_at' => $s1 - 2 * 86400, 'end_at' => $s1 - 2 * 86400 + 25 * 3600, 'plan' => 'custom', 'target_min' => 1440]);
check($st === 200 && $cu['fast']['plan'] === 'custom' && $cu['fast']['target_min'] === 1440 && $cu['fast']['met'], 'a custom-length fast');
[$st, $dl] = api('fasting/delete', ['id' => $cu['fast']['id']]);
[$st2, $rs] = api('fasting/restore', $dl['deleted']);
check($st === 200 && $st2 === 200 && $rs['fast']['minutes'] === 1500, 'delete a fast, and undo');
// Schedule: starts on its own at the scheduled time, ends at its goal, and doesn't restart once ended.
$startHm = date('H:i', $now - 2 * 3600);
$endHm = date('H:i', $now + 6 * 3600);
q('DELETE FROM fasts WHERE user_id = 1 AND start_at > ?', [$now - 6 * 3600]);
q('UPDATE diary_entries SET created_at = created_at - 86400 WHERE user_id = 1 AND created_at > ?', [$now - 6 * 3600]); // food since the start would hold the schedule back
[$st] = api('settings', ['fasting' => ['schedule' => ['on' => true, 'start' => $startHm, 'end' => $endHm, 'days' => [0, 1, 2, 3, 4, 5, 6]]]]);
[, $fz] = api('fasting');
$schedStart = strtotime(date('Y-m-d', $now - 2 * 3600) . " $startHm");
check(($fz['current']['source'] ?? '') === 'schedule' && $fz['current']['start_at'] === $schedStart && $fz['current']['target_min'] === 480, 'the schedule starts a fast at its start time');
api('fasting/end', []);
[, $fz] = api('fasting');
check($fz['current'] === null, 'a scheduled fast you ended doesn’t start again');
fasting_tick(1, $now + 9 * 3600);
check((int) q_val("SELECT COUNT(*) FROM fasts WHERE user_id = 1 AND end_at IS NULL") === 0, 'nothing left running past the schedule');
q("DELETE FROM fasts WHERE user_id = 1 AND sched_key IS NOT NULL");
fasting_tick(1, $now);
fasting_tick(1, $schedStart + 480 * 60 + 60);
$auto = q_one("SELECT * FROM fasts WHERE user_id = 1 AND source = 'schedule' ORDER BY id DESC LIMIT 1");
check($auto && (int) $auto['end_at'] === $schedStart + 480 * 60, 'a scheduled fast ends on its own at its goal');
api('settings', ['fasting' => ['schedule' => ['on' => false]]]);
// Notifications: the goal once.
q('DELETE FROM fasts WHERE user_id = 1');
db_insert('fasts', ['user_id' => 1, 'start_at' => $now - 16 * 3600 - 300, 'end_at' => null, 'target_min' => 960, 'plan' => '16:8', 'source' => 'timer', 'notified' => 'half', 'created_at' => $now]);
$pushed = [];
fasting_reminders(1, $now, function ($k, $msg) use (&$pushed) { $pushed[] = $k; }, fn($k) => null, fn($k) => false);
fasting_reminders(1, $now + 60, function ($k, $msg) use (&$pushed) { $pushed[] = $k; }, fn($k) => null, fn($k) => false);
check(count(array_filter($pushed, fn($k) => str_starts_with($k, 'fast_goal:'))) === 1, 'a notification when the fast reaches its goal, once');
// Goals, challenge and reward.
q('DELETE FROM fasts WHERE user_id = 1');
for ($i = 1; $i <= 3; $i++) db_insert('fasts', ['user_id' => 1, 'start_at' => $now - $i * 86400 - 17 * 3600, 'end_at' => $now - $i * 86400, 'target_min' => 960, 'plan' => '16:8', 'source' => 'manual', 'notified' => 'goal,half', 'created_at' => $now]);
[$st, $g] = api('game/save', ['kind' => 'goal', 'metric' => 'fast_count', 'threshold' => 16, 'target' => 4, 'name' => '4 fasts of 16 h', 'reward' => 'New lifting belt',
    'start_date' => date('Y-m-d', $now - 5 * 86400), 'end_date' => date('Y-m-d', $now + 20 * 86400)]);
$fg = array_values(array_filter($g['goals'] ?? [], fn($x) => $x['id'] === $g['id']))[0] ?? null;
check($st === 200 && $fg && $fg['reward'] === 'New lifting belt' && $fg['current'] == 3 && $fg['start'] == 0, 'a fasting goal counts fasts at the length, with its reward');
[$st, $p] = api('fasting/save', ['start_at' => $now - 17 * 3600, 'end_at' => $now - 60, 'plan' => '16:8']);
check($st === 200 && ($p['goals_done'][0]['reward'] ?? '') === 'New lifting belt', 'the fast that finishes the goal brings its reward');
[, $sum] = api('summary');
check(($sum['celebrate'][0]['id'] ?? 0) === $g['id'] && isset($sum['fasting']['last']), 'the finish waits on Today until it has been shown');
api('goals/celebrated', ['ids' => [$g['id']]]);
[, $sum] = api('summary');
check(!$sum['celebrate'], 'and shows once');
[, $ms] = api('milestones');
$keys = array_column($ms['milestones'] ?? [], 'earned', 'key');
check(!empty($keys['fastgoal_' . $g['id']]) && !empty($keys['fasts_1']), 'a finished fasting goal is a badge of its own');
[$st, $c] = api('game/save', ['kind' => 'challenge', 'metric' => 'fast_days', 'per_week' => 5, 'name' => 'Fast 5 days a week']);
$ch = array_values(array_filter($c['challenges'] ?? [], fn($x) => $x['id'] === $c['id']))[0] ?? null;
$wk = array_values(array_filter($c['state']['week']['items'] ?? $c['state']['week']['challenges'] ?? [], fn($x) => ($x['id'] ?? 0) === $c['id']))[0] ?? null;
check($st === 200 && $ch && $wk && $wk['unit'] === 'days' && $wk['value'] >= 1, 'a fasting challenge counts days at goal each week');
q('DELETE FROM goals WHERE id IN (?, ?)', [$g['id'], $c['id']]);
q('DELETE FROM fasts WHERE user_id = 1');

/* Deficit warning settings */
[, $sx] = api('settings');
check(($sx['settings']['deficit']['warn_kcal'] ?? null) === 500 && $sx['settings']['deficit']['before_log'] === true, 'the deficit warning starts at 500 kcal');
[$st, $sx] = api('settings', ['deficit' => ['warn_mode' => 'nope', 'warn_kcal' => 99999, 'warn_pct' => 0, 'show_today' => false]]);
check($st === 200 && $sx['settings']['deficit']['warn_mode'] === 'kcal' && $sx['settings']['deficit']['warn_kcal'] === 2000 && $sx['settings']['deficit']['warn_pct'] === 1 && $sx['settings']['deficit']['show_today'] === false, 'deficit settings are kept in range');
api('settings', ['deficit' => ['warn_mode' => 'kcal', 'warn_kcal' => 500, 'warn_pct' => 10, 'show_today' => true]]);

/* About you fields never saved */
[, $sum] = api('summary');
check(is_array($sum['about_missing'] ?? null), 'the summary says which About you fields were never saved');

/* Fixing or deleting a body measurement entry */
api('measurements/save_many', ['date' => $yday, 'values' => ['waist' => 90.5, 'neck' => 40]]);
$wid = (int) q_val("SELECT id FROM measurements WHERE user_id = 1 AND kind = 'waist' AND date = ?", [$yday]);
[$st] = api('measurements/save', ['kind' => 'waist', 'date' => $yday, 'value' => 88.9]);
check($st === 200 && (float) q_val('SELECT value FROM measurements WHERE id = ?', [$wid]) === 88.9, 'a measurement entry can be corrected in place');
[$st] = api('measurements/delete', ['id' => $wid]);
[, $body] = api('body');
check($st === 200 && !q_val('SELECT 1 FROM measurements WHERE id = ?', [$wid]) && !array_filter($body['measurements'], fn($m) => $m['id'] === $wid)
    && q_val("SELECT 1 FROM measurements WHERE user_id = 1 AND kind = 'neck' AND date = ?", [$yday]), 'deleting one entry removes only that entry');
db_insert('users', ['username' => 'other', 'password_hash' => 'x', 'settings' => null, 'created_at' => time()]);
$theirs = db_insert('measurements', ['user_id' => (int) q_val("SELECT id FROM users WHERE username = 'other'"), 'date' => $yday, 'kind' => 'waist', 'value' => 80]);
api('measurements/delete', ['id' => $theirs]);
check((bool) q_val('SELECT 1 FROM measurements WHERE id = ?', [$theirs]), "you can't delete someone else's measurement");

/* Back to the default: WHOOP on, Apple Health switched off (kept, unused) */
file_put_contents("$tmp.php", '<?php return ' . var_export($cfg, true) . ';');
clearstatcache(); usleep(2200000);
[$st] = api('sync/health', ['key' => $hkey, 'steps' => '5000', 'steps_dates' => $d0], [], ['anonymous' => true]);
[$st2] = api('health/sync/status');
[, $sum] = api('summary', null, ['from' => $yday, 'to' => $today]);
check($st === 404 && $st2 === 404 && $sum['apple_health']['enabled'] === false && $sum['health_sync_at'] === null && $sum['whoop']['enabled'] === true,
    'Apple Health off: its routes answer 404, WHOOP is on');
q('DELETE FROM whoop_daily WHERE user_id = 1');
db_insert('whoop_daily', ['user_id' => 1, 'date' => $yday, 'step_count' => 11234, 'kcal' => 3100, 'rhr' => 52, 'recovery' => 66, 'sleep_hours' => 7.2]);
[, $sum] = api('summary', null, ['from' => $yday, 'to' => $today]);
$ah = $sum['days'][0]['ah'] ?? [];
check(($ah['source'] ?? '') === 'whoop' && $ah['steps'] === 11234 && $ah['rhr'] == 52 && $ah['active_kcal'] > 0 && $ah['active_kcal'] < 3100 && $ah['vo2max'] === null,
    'WHOOP feeds the daily numbers: steps, active energy (less resting), resting heart rate');
$stepsHabit = (int) q_val("SELECT id FROM habits WHERE user_id = 1 AND kind = 'steps'");
[, $hb] = api('habits', null, ['date' => $yday]);
$sh = array_values(array_filter($hb['habits'], fn($x) => $x['kind'] === 'steps'))[0] ?? null;
check(!$stepsHabit || ($sh && ($sh['value'] ?? null) == 11234 && ($sh['source'] ?? '') === 'whoop'), 'the steps habit checks itself from WHOOP');
// A WHOOP run nobody logged counts toward Output from its zones; a lift logged in the app picks up the WHOOP workout at the same time.
db_insert('whoop_workouts', ['user_id' => 1, 'whoop_id' => 'w-zones-run', 'date' => $yday, 'sport' => 'Running', 'start_at' => date('c', strtotime("$yday 06:00")), 'end_at' => date('c', strtotime("$yday 06:40")),
    'strain' => 11, 'avg_hr' => 152, 'zones' => json_encode([60, 120, 600, 900, 600, 120])]);
db_insert('whoop_workouts', ['user_id' => 1, 'whoop_id' => 'w-zones-lift', 'date' => $yday, 'sport' => 'Weightlifting', 'start_at' => date('c', strtotime("$yday 17:00")), 'end_at' => date('c', strtotime("$yday 18:00")),
    'strain' => 8, 'avg_hr' => 118, 'zones' => json_encode([900, 1500, 900, 300, 0, 0])]);
$lift = db_insert('workouts', ['user_id' => 1, 'date' => $yday, 'name' => 'WHOOP matched lift', 'duration_min' => 55, 'started_at' => strtotime("$yday 17:02"), 'created_at' => strtotime("$yday 18:00")]);
[$st, $out] = api('output', null, ['from' => $yday, 'to' => $yday]);
$acts = $out['days'][0]['activities'] ?? [];
$run = array_values(array_filter($acts, fn($a) => $a['type'] === 'whoop' && str_starts_with($a['name'], 'Run')))[0] ?? null;
$lw = array_values(array_filter($acts, fn($a) => $a['type'] === 'workout' && $a['id'] === $lift))[0] ?? null;
check($st === 200 && $run && $run['source'] === 'whoop' && $run['heart'] > 0 && $run['avg_hr'] === 152, 'Output: a WHOOP-only run counts from its heart rate zones');
check($lw && str_starts_with($lw['source'], 'whoop') && $lw['avg_hr'] === 118 && !array_filter($acts, fn($a) => $a['type'] === 'whoop' && str_contains($a['name'], 'Strength')),
    'Output: a logged lift uses the WHOOP workout at the same time, which is not counted twice');
// Configs from before the switch: no "enabled" key, keys filled in, means on.
$cfgLegacy = $cfg; unset($cfgLegacy['whoop']['enabled'], $cfgLegacy['apple_health']); $cfgLegacy['whoop']['client_id'] = 'abc'; $cfgLegacy['whoop']['client_secret'] = 'def';
file_put_contents("$tmp.php", '<?php return ' . var_export($cfgLegacy, true) . ';');
clearstatcache(); usleep(2200000);
[, $sum] = api('summary', null, ['from' => $yday, 'to' => $today]);
check($sum['whoop']['enabled'] === true && $sum['apple_health']['enabled'] === false, 'an older config with WHOOP keys and no switch: WHOOP on, Apple Health off');
file_put_contents("$tmp.php", '<?php return ' . var_export($cfg, true) . ';');
clearstatcache(); usleep(2200000);

/* upgrading from version 7: planks never logged with reps are held for time */
$oldPlank = db_insert('exercises', ['user_id' => 1, 'name' => 'plank', 'muscle' => 'Core', 'archived' => 0]);
$repPlank = db_insert('exercises', ['user_id' => 1, 'name' => 'Plank', 'muscle' => 'Core', 'archived' => 0]);
$wo = db_insert('workouts', ['user_id' => 1, 'date' => $yday, 'name' => 'Old', 'created_at' => time()]);
db_insert('workout_sets', ['workout_id' => $wo, 'exercise_id' => $repPlank, 'reps' => 1]);
q("UPDATE meta SET v = '7' WHERE k = 'schema_version'");
api('exercises');
check(q_val('SELECT measure FROM exercises WHERE id = ?', [$oldPlank]) === 'time' && q_val('SELECT measure FROM exercises WHERE id = ?', [$repPlank]) === 'reps', 'version 7 database: unlogged planks switch to time, ones logged with reps stay');

/* upgrading from version 6: the starter Stretch habit becomes a stretching habit */
$oldHabit = db_insert('habits', ['user_id' => 1, 'name' => 'Stretch', 'slot' => 'day', 'kind' => 'minutes', 'target' => 10, 'active' => 1, 'position' => 99, 'created_at' => time()]);
q("UPDATE meta SET v = '6' WHERE k = 'schema_version'");
api('habits');
check(q_val('SELECT kind FROM habits WHERE id = ?', [$oldHabit]) === 'mobility', 'version 6 database: Stretch habit counts stretching sessions');

/* upgrading from version 5: free-text equipment mapped onto the list */
$custom = db_insert('exercises', ['user_id' => 1, 'name' => 'Old curl', 'muscle' => 'Biceps', 'equipment' => 'ez curl bar', 'archived' => 0]);
$crunch = db_insert('exercises', ['user_id' => 1, 'name' => 'Old crunch', 'muscle' => 'abs', 'equipment' => 'none', 'archived' => 0]);
q("UPDATE meta SET v = '5' WHERE k = 'schema_version'");
api('exercises');
check(q_val('SELECT equipment FROM exercises WHERE id = ?', [$custom]) === 'EZ bar' && q_val('SELECT equipment FROM exercises WHERE id = ?', [$crunch]) === 'Bodyweight'
    && q_val('SELECT kind FROM exercises WHERE id = ?', [$crunch]) === 'core' && q_val('SELECT kind FROM exercises WHERE id = ?', [$custom]) === 'lift', 'version 5 database: equipment mapped, ab work becomes core');

/* upgrading from version 2: old doses move to the new table */
q('DELETE FROM med_doses');
db_insert('health_doses', ['user_id' => 1, 'item_id' => $vd, 'date' => $yday, 'taken_at' => time()]);
q("UPDATE meta SET v = '2' WHERE k = 'schema_version'");
api('health/items');
check((int) q_val('SELECT COUNT(*) FROM med_doses WHERE item_id = ? AND date = ? AND slot = 0', [$vd, $yday]) === 1 && (int) q_val("SELECT v FROM meta WHERE k = 'schema_version'") === SCHEMA_VERSION, 'version 2 database: doses copied to the new table');

echo $fails ? "\n$fails FAILED\n" : "\nAll API tests passed\n";
exit($fails ? 1 : 0);
