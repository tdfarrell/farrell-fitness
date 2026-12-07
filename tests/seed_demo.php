<?php
// Fills a LOCAL test database with ~10 weeks of realistic sample data. CLI only; never run on the live site.
//   php tests/seed_demo.php
if (PHP_SAPI !== 'cli') exit;
require __DIR__ . '/../api/lib/db.php';
require __DIR__ . '/../api/lib/util.php';
require __DIR__ . '/../api/lib/backup.php';
require __DIR__ . '/../api/lib/seed.php';
config();
ensure_schema();
if ((config()['db']['driver'] ?? '') !== 'sqlite') { fwrite(STDERR, "Refusing to seed a non-SQLite database.\n"); exit(1); }

$uid = 1;
mt_srand(11);
$g = function () { $s = 0; for ($i = 0; $i < 6; $i++) $s += mt_rand() / mt_getrandmax(); return ($s - 3) / sqrt(0.5); };
foreach (['diary_entries', 'weights', 'whoop_daily', 'whoop_workouts', 'checkins', 'days', 'health_daily', 'hr_minutes', 'drinks', 'cardio'] as $t) q("DELETE FROM $t WHERE user_id = ?", [$uid]);
q('DELETE FROM workout_sets'); q('DELETE FROM workouts');

$days = 70;
$mass = 90.8;
$start = strtotime(date('Y-m-d') . " -$days days");
$meals = ['Breakfast' => 0.25, 'Lunch' => 0.32, 'Dinner' => 0.33, 'Snacks' => 0.10];
$mealHour = ['Breakfast' => 7.5, 'Lunch' => 12.5, 'Dinner' => 19.5, 'Snacks' => 15.5];
$liftDows = [2, 4, 5, 6];
db_update('users', ['settings' => json_encode(['units' => 'imperial', 'goal' => ['type' => 'lose', 'rate_pct' => 0.55], 'height_cm' => 183, 'birth_year' => 1986, 'activity' => 'moderate'])], ['id' => $uid]);

for ($i = 0; $i <= $days; $i++) {
    $date = date('Y-m-d', strtotime(date("Y-m-d", $start) . " 12:00 +$i days"));
    $isToday = $i === $days;
    $trueE = 2790 + $i * 0.8;
    $kcal = 2280 + $g() * 160;
    if (mt_rand(1, 100) <= 92 || $isToday) {
        $frac = $isToday ? 0.62 : 1;
        $lifting = in_array((int) date('N', strtotime(date("Y-m-d", $start) . " 12:00 +$i days")), $liftDows, true);
        foreach ($meals as $m => $share) {
            if ($isToday && $m !== 'Breakfast' && $m !== 'Lunch') continue;
            $k = $kcal * $share * ($isToday ? 1.2 : 1) * ($lifting ? 1.04 : 0.97);
            $pShare = ['Breakfast' => 0.34, 'Lunch' => 0.24, 'Dinner' => 0.36, 'Snacks' => 0.2][$m];
            $p = $k * $pShare / 4; $f = $k * 0.29 / 9; $c = ($k - $p * 4 - $f * 9) / 4;
            // Lifting days: a carb-heavy snack before the 6 pm session about half the time.
            $hour = $mealHour[$m] + ($lifting && $m === 'Snacks' && mt_rand(0, 1) ? 0.8 : 0);
            $when = strtotime("$date 00:00") + (int) ($hour * 3600) + mt_rand(-900, 900);
            if ($lifting && $m === 'Dinner') $when = strtotime("$date 19:20") + mt_rand(0, 1800);
            db_insert('diary_entries', ['user_id' => $uid, 'date' => $date, 'meal' => $m, 'food_id' => null, 'name' => "$m (sample)", 'brand' => null, 'grams' => null, 'quantity' => 1, 'portion_label' => null,
                'kcal' => round($k), 'protein' => round($p, 1), 'carbs' => round($c * ($lifting && $m === 'Snacks' ? 1.4 : 1), 1), 'fat' => round($f, 1), 'fiber' => round($k / 1000 * 13, 1), 'created_at' => min(time(), $when)]);
        }
    }
    if (mt_rand(1, 100) <= 88) db_insert('weights', ['user_id' => $uid, 'date' => $date, 'weight_kg' => round($mass + $g() * 0.35, 2), 'body_fat' => null]);
    $mass += ($kcal - $trueE) / 7700;

    $rec = max(8, min(99, (int) round(62 + $g() * 16)));
    $light = 3.6 + $g() * 0.3; $deep = 1.5 + $g() * 0.2; $rem = 1.9 + $g() * 0.25;
    db_insert('whoop_daily', ['user_id' => $uid, 'date' => $date, 'cycle_id' => (string) (1000 + $i), 'strain' => round(10.5 + $g() * 2.5, 1), 'kcal' => round($trueE + 200 + $g() * 160),
        'avg_hr' => 64, 'max_hr' => 160, 'recovery' => $rec, 'hrv' => round(58 + ($rec - 60) * 0.4 + $g() * 4, 1), 'rhr' => (int) round(53 - ($rec - 60) * 0.06 + $g()),
        'spo2' => 96.2, 'skin_temp' => 33.6, 'sleep_perf' => (int) round(86 + $g() * 6), 'sleep_eff' => 91.0, 'sleep_consistency' => 78,
        'sleep_hours' => round($light + $deep + $rem, 2), 'sleep_need_hours' => 8.0, 'sleep_light' => round($light, 2), 'sleep_deep' => round($deep, 2), 'sleep_rem' => round($rem, 2), 'resp_rate' => 15.4,
        'step_count' => (int) round(9200 + $g() * 2200)]);
    // Apple Health: steps slip after week 5 (a fat-loss phase), resting HR creeps up over the last 10 days.
    $dowN = (int) date('N', strtotime(date("Y-m-d", $start) . " 12:00 +$i days"));
    $steps = (int) round(($i < 35 ? 9600 : 7500) + ($dowN >= 6 ? -2600 : 0) + $g() * 1100);
    $rhrV = round(54 + ($i > $days - 10 ? 4 : 0) + $g() * 1.1, 1);
    db_insert('health_daily', ['user_id' => $uid, 'date' => $date, 'steps' => $isToday ? 6214 : $steps, 'active_kcal' => round(($isToday ? 380 : 420 + $steps * 0.03) + $g() * 40),
        'exercise_min' => round(in_array($dowN, $liftDows, true) ? 34 + $g() * 6 : 18 + $g() * 6), 'rhr' => $rhrV,
        'vo2max' => $i % 9 === 3 ? round(44 + $i * 0.03, 1) : null, 'hrr' => in_array($dowN, [2, 5], true) ? round(23 + $i * 0.08 + $g(), 0) : null, 'updated_at' => time()]);
    // Drinks on some Fridays and Saturdays.
    if (in_array($dowN, [5, 6], true) && mt_rand(1, 100) <= 45) db_insert('drinks', ['user_id' => $uid, 'date' => $date, 'kind' => 'alcohol', 'amount' => mt_rand(3, 4), 'label' => 'Beer', 'kcal' => null, 'logged_at' => strtotime("$date 21:00")]);
    elseif (mt_rand(1, 100) <= 30) db_insert('drinks', ['user_id' => $uid, 'date' => $date, 'kind' => 'alcohol', 'amount' => 1, 'label' => 'Wine', 'kcal' => null, 'logged_at' => strtotime("$date 20:00")]);
    // A Sunday run with heart rate.
    if ($dowN === 7 && !$isToday) {
        $dur = 2400 + mt_rand(0, 1200);
        db_insert('cardio', ['user_id' => $uid, 'date' => $date, 'start_time' => '09:00', 'activity' => 'Run', 'setting' => 'road', 'duration_s' => $dur, 'distance_m' => round($dur / 360 * 1000), 'effort' => 6, 'created_at' => time()]);
        $t0 = strtotime("$date 09:00");
        for ($m = 0; $m < $dur / 60; $m++) q('INSERT INTO hr_minutes (user_id, ts, bpm) VALUES (?, ?, ?)', [$uid, $t0 + $m * 60, (int) round(min(150, 110 + $m * 1.6) + $m * 0.12 + $g() * 2)]);
    }
    if ($i % 7 === 5) db_insert('whoop_workouts', ['user_id' => $uid, 'whoop_id' => "w$i", 'date' => $date, 'sport' => 'Cycling', 'start_at' => "{$date}T17:00:00.000Z", 'end_at' => "{$date}T17:45:00.000Z", 'strain' => 10.2, 'kcal' => 480, 'avg_hr' => 128, 'max_hr' => 151, 'zones' => json_encode([120, 600, 1200, 600, 180, 0])]);
}

// Training: upper/lower four days a week with slow progression.
$ex = fn($n) => (int) q_val('SELECT id FROM exercises WHERE user_id = ? AND name = ?', [$uid, $n]);
$plans = [
    'Upper A' => [['Bench press', 88, 6], ['Weighted pull-up', 11, 7], ['Overhead press', 52, 8], ['Chest-supported row', 30, 10]],
    'Lower A' => [['Back squat', 118, 5], ['Romanian deadlift', 100, 8], ['Leg press', 200, 10]],
    'Upper B' => [['Incline dumbbell press', 32, 9], ['Lat pulldown', 70, 10], ['Seated dumbbell press', 26, 10]],
    'Lower B' => [['Deadlift', 160, 4], ['Bulgarian split squat', 24, 8], ['Leg extension', 60, 12]],
];
$order = array_keys($plans);
$w = 0;
for ($i = 0; $i < $days; $i++) {
    $dow = (int) date('N', strtotime(date("Y-m-d", $start) . " 12:00 +$i days"));
    if (!in_array($dow, [2, 4, 5, 6], true)) continue;
    $name = $order[$w % 4];
    $date = date('Y-m-d', strtotime(date("Y-m-d", $start) . " 12:00 +$i days"));
    $dur = 48 + mt_rand(0, 12);
    $t0 = strtotime("$date 18:00");
    if ($t0 > time()) continue;
    $wid = db_insert('workouts', ['user_id' => $uid, 'date' => $date, 'name' => $name, 'notes' => null, 'duration_min' => $dur, 'effort' => mt_rand(7, 8), 'started_at' => $t0, 'created_at' => $t0 + $dur * 60]);
    for ($m = 0; $m < $dur; $m++) q('INSERT INTO hr_minutes (user_id, ts, bpm) VALUES (?, ?, ?)', [$uid, $t0 + $m * 60, (int) round(105 + 25 * (($m % 5) < 2 ? 1 : 0.3) + $g() * 4)]);
    $pos = 0;
    $prog = 1 + 0.004 * $w;
    foreach ($plans[$name] as [$n, $kg, $reps]) {
        $id = $ex($n);
        db_insert('workout_sets', ['workout_id' => $wid, 'exercise_id' => $id, 'position' => $pos++, 'reps' => 8, 'weight_kg' => round($kg * 0.6 / 2.5) * 2.5, 'rpe' => null, 'warmup' => 1]);
        $stall = $n === 'Bench press' && $i > $days - 14 ? 1 + 0.004 * ($w - 4) : $prog;
        for ($s = 0; $s < 3; $s++) db_insert('workout_sets', ['workout_id' => $wid, 'exercise_id' => $id, 'position' => $pos++, 'reps' => $reps - ($s === 2 ? 1 : 0), 'weight_kg' => round($kg * $stall / 1.25) * 1.25, 'rpe' => 7 + $s, 'warmup' => 0]);
    }
    $w++;
}

// Past weekly check-ins on Mondays, last one 8 days ago so a new one is due.
foreach ([36, 29, 22, 15, 8] as $k => $back) {
    db_insert('checkins', ['user_id' => $uid, 'date' => date('Y-m-d', strtotime("-$back days")), 'expenditure' => 2600 + $k * 45, 'trend_kg' => 90.5 - $k * 0.45,
        'kcal' => 2160 + $k * 30, 'protein' => 180, 'carbs' => 205 + $k * 7, 'fat' => 72, 'detail' => null]);
}
// Waist every week (down slowly), grip and benchmark tests, processing levels on food, rep ranges.
q("DELETE FROM measurements WHERE user_id = ? AND (kind IN ('waist', 'grip') OR kind LIKE 'bm_%')", [$uid]);
for ($w = 0; $w < 10; $w++) db_insert('measurements', ['user_id' => $uid, 'date' => date('Y-m-d', strtotime("-" . (63 - $w * 7) . " days")), 'kind' => 'waist', 'value' => round(99.5 - $w * 0.55, 1), 'value2' => null, 'note' => null]);
foreach ([[84, 49, 47, 28, 105, 1685, 76], [0, 52, 50, 34, 118, 1640, 81]] as [$ago, $r, $l, $pu, $pl, $k5, $bj]) {
    $d = date('Y-m-d', strtotime("-$ago days"));
    db_insert('measurements', ['user_id' => $uid, 'date' => $d, 'kind' => 'grip', 'value' => $l, 'value2' => $r, 'note' => null]);
    foreach (['bm_pushups' => $pu, 'bm_plank' => $pl, 'bm_5k' => $k5, 'bm_boxjump' => $bj] as $k => $v) db_insert('measurements', ['user_id' => $uid, 'date' => $d, 'kind' => $k, 'value' => $v, 'value2' => null, 'note' => null]);
}
q("UPDATE diary_entries SET upf = 0 WHERE user_id = ?", [$uid]);
foreach (q_all("SELECT id, date, meal FROM diary_entries WHERE user_id = ?", [$uid]) as $e) {
    $we = (int) date('N', strtotime($e['date'])) >= 6;
    if ($e['meal'] === 'Snacks' || ($we && $e['meal'] === 'Dinner') || mt_rand(1, 100) <= 12) q('UPDATE diary_entries SET upf = 1, name = ? WHERE id = ?', [$e['meal'] === 'Snacks' ? 'Protein bar' : ($we ? 'Takeout pizza' : 'Packaged bagel'), $e['id']]);
}
q("UPDATE exercises SET rep_lo = 8, rep_hi = 12 WHERE user_id = ? AND name IN ('Overhead press', 'Lat pulldown', 'Leg extension')", [$uid]);
db_meta_set('health_sync_' . $uid, (string) (time() - 1800));
echo "Seeded $days days of sample data.\n";
