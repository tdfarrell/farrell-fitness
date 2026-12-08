<?php
// The WHOOP sync against a fake WHOOP API: cycles are filed under the day you wake up in, so today's
// recovery, strain and steps land on today and no two cycles share a date; the version 12 upgrade
// clears misdated days and asks for a one-year rebuild. Run: php tests/whoop_sync_test.php
declare(strict_types=1);

$tmp = sys_get_temp_dir() . '/ff_whoop_' . getmypid();
@mkdir($tmp);
file_put_contents("$tmp/config.php", '<?php return ' . var_export([
    'db' => ['driver' => 'sqlite', 'sqlite_path' => "$tmp/app.sqlite"], 'data_dir' => "$tmp/data", 'base_url' => 'http://localhost',
    'timezone' => 'America/New_York', 'whoop' => ['enabled' => true, 'client_id' => 'x', 'client_secret' => 'y'], 'cron_secret' => str_repeat('z', 32),
], true) . ';');
putenv("FF_CONFIG=$tmp/config.php");

require __DIR__ . '/../api/lib/db.php';
require __DIR__ . '/../api/lib/util.php';
require __DIR__ . '/../api/lib/auth.php';
require __DIR__ . '/../api/lib/settings.php';
require __DIR__ . '/../api/lib/cardio.php';
require __DIR__ . '/../api/lib/whoop.php';

$failed = 0;
function check(bool $ok, string $label): void { global $failed; echo ($ok ? 'ok   ' : 'FAIL ') . $label . "\n"; if (!$ok) $failed++; }

ensure_schema();
db_insert('users', ['username' => 'tim', 'password_hash' => 'x', 'settings' => null, 'created_at' => time()]);
db_insert('whoop_tokens', ['user_id' => 1, 'whoop_user_id' => 'u', 'access_token' => 'a', 'refresh_token' => 'r', 'expires_at' => time() + 3600, 'last_sync_at' => null]);

// Two nights in New York (-05:00): asleep 11:10 pm on Dec 5 (cycle starts the 5th) and 12:40 am on Dec 7 (starts the 7th).
// Before the fix the first landed on the 5th and today's on the 7th only by luck; asleep 11 pm on the 6th would have put today on the 6th.
$cycles = [
    ['id' => 101, 'start' => '2026-12-06T04:10:00.000Z', 'end' => '2026-12-07T05:40:00.000Z', 'timezone_offset' => '-05:00', 'score_state' => 'SCORED',
     'score' => ['strain' => 11.2, 'kilojoule' => 12000, 'average_heart_rate' => 70, 'max_heart_rate' => 160], 'step_count' => 9100],
    ['id' => 102, 'start' => '2026-12-07T05:40:00.000Z', 'end' => null, 'timezone_offset' => '-05:00', 'score_state' => 'SCORED',
     'score' => ['strain' => 6.3, 'kilojoule' => 6000, 'average_heart_rate' => 66, 'max_heart_rate' => 120], 'step_count' => 6814],
    // Asleep 10:50 pm on Dec 4: the 5th.
    ['id' => 100, 'start' => '2026-12-05T03:50:00.000Z', 'end' => '2026-12-06T04:10:00.000Z', 'timezone_offset' => '-05:00', 'score_state' => 'SCORED',
     'score' => ['strain' => 9.0, 'kilojoule' => 11000], 'step_count' => 8000],
];
$recovery = [
    ['cycle_id' => 100, 'created_at' => '2026-12-05T12:00:00.000Z', 'score_state' => 'SCORED', 'score' => ['recovery_score' => 70, 'hrv_rmssd_milli' => 30, 'resting_heart_rate' => 55]],
    ['cycle_id' => 101, 'created_at' => '2026-12-06T12:00:00.000Z', 'score_state' => 'SCORED', 'score' => ['recovery_score' => 55, 'hrv_rmssd_milli' => 26, 'resting_heart_rate' => 57]],
    ['cycle_id' => 102, 'created_at' => '2026-12-07T12:00:00.000Z', 'score_state' => 'SCORED', 'score' => ['recovery_score' => 38, 'hrv_rmssd_milli' => 21, 'resting_heart_rate' => 60]],
];
$sleep = [
    ['id' => 's2', 'start' => '2026-12-07T05:40:00.000Z', 'end' => '2026-12-07T13:20:00.000Z', 'timezone_offset' => '-05:00', 'nap' => false, 'score_state' => 'SCORED',
     'score' => ['sleep_performance_percentage' => 83, 'stage_summary' => ['total_light_sleep_time_milli' => 13920000, 'total_slow_wave_sleep_time_milli' => 6300000, 'total_rem_sleep_time_milli' => 6720000]]],
];
$GLOBALS['ff_http_mock'] = function ($method, $url) use ($cycles, $recovery, $sleep) {
    $path = parse_url($url, PHP_URL_PATH);
    $recs = str_ends_with($path, '/cycle') ? $cycles : (str_ends_with($path, '/recovery') ? $recovery : (str_ends_with($path, '/sleep') ? $sleep : []));
    return [200, ['records' => $recs]];
};

check(whoop_cycle_date('2026-12-07T04:00:00.000Z', '-05:00') === '2026-12-07', 'asleep at 11 pm on the 6th: the cycle is the 7th');
check(whoop_cycle_date('2026-12-07T06:00:00.000Z', '-05:00') === '2026-12-07', 'asleep at 1 am on the 7th: the cycle is the 7th');
check(whoop_cycle_date('2026-12-07T01:00:00.000Z', '-05:00') === '2026-12-07', 'asleep at 8 pm on the 6th: the cycle is the 7th');

whoop_sync(1);
$day = fn($d) => q_one('SELECT * FROM whoop_daily WHERE user_id = 1 AND date = ?', [$d]);
$t = $day('2026-12-07');
check($t && (int) $t['recovery'] === 38 && (float) $t['strain'] === 6.3 && (int) $t['step_count'] === 6814 && (int) $t['sleep_perf'] === 83,
    "today's recovery, strain, steps and sleep all land on today");
$y = $day('2026-12-06');
check($y && (int) $y['recovery'] === 55 && (float) $y['strain'] === 11.2 && (int) $y['step_count'] === 9100, "yesterday keeps yesterday's numbers (asleep before midnight)");
$f = $day('2026-12-05');
check($f && (int) $f['recovery'] === 70 && (int) $f['step_count'] === 8000, 'no two cycles share a date, so nothing is overwritten');
check((int) q_val('SELECT COUNT(*) FROM whoop_daily') === 3, 'one row per day');

// The version 12 upgrade: misdated rows go, and the next sync re-reads a year.
q('UPDATE whoop_daily SET date = ? WHERE date = ?', ['2026-12-04', '2026-12-05']);
q('UPDATE whoop_tokens SET last_sync_at = ?', [time()]);
q("UPDATE meta SET v = '11' WHERE k = 'schema_version'");
$asked = [];
$GLOBALS['ff_http_mock'] = function ($method, $url) use ($cycles, $recovery, $sleep, &$asked) {
    parse_str((string) parse_url($url, PHP_URL_QUERY), $qs);
    $asked[] = $qs['start'] ?? '';
    $path = parse_url($url, PHP_URL_PATH);
    $recs = str_ends_with($path, '/cycle') ? $cycles : (str_ends_with($path, '/recovery') ? $recovery : (str_ends_with($path, '/sleep') ? $sleep : []));
    return [200, ['records' => $recs]];
};
$v = (int) (q_val("SELECT v FROM meta WHERE k = 'schema_version'") ?? 0);
if ($v === 11) {
    $pdo = db();
    migrate_data($pdo, 11);
    q("UPDATE meta SET v = ? WHERE k = 'schema_version'", [(string) SCHEMA_VERSION]);
    check((int) q_val('SELECT COUNT(*) FROM whoop_daily') === 0 && (int) q_val('SELECT last_sync_at FROM whoop_tokens') === 0, 'the upgrade clears copied WHOOP days and asks for a rebuild');
    whoop_sync(1);
    check($asked && strtotime($asked[0]) < time() - 360 * 86400, 'the rebuild re-reads a year from WHOOP');
    check(!$day('2026-12-04') && $day('2026-12-05') && (int) q_val('SELECT COUNT(*) FROM whoop_daily') === 3, 'after the rebuild every day sits on the right date');
    check((int) q_val('SELECT last_sync_at FROM whoop_tokens') > time() - 60, 'later syncs go back to reading the last few days');
} else {
    check(false, 'schema version is kept somewhere this test does not know about');
}

@unlink("$tmp/app.sqlite"); @unlink("$tmp/config.php"); @rmdir($tmp);
echo $failed ? "$failed WHOOP sync checks failed\n" : "All WHOOP sync checks passed\n";
exit($failed ? 1 : 0);
