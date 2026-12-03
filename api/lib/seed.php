<?php
// Starter exercise library and routines for a new account.

function seed_exercises(int $uid): void {
    if ((int) q_val('SELECT COUNT(*) FROM exercises WHERE user_id = ?', [$uid]) > 0) return;
    $list = [
        ['Bench press', 'Chest', 'Barbell'], ['Incline bench press', 'Chest', 'Barbell'], ['Incline dumbbell press', 'Chest', 'Dumbbell'],
        ['Dumbbell bench press', 'Chest', 'Dumbbell'], ['Chest fly', 'Chest', 'Cable'], ['Dip', 'Chest', 'Bodyweight'], ['Push-up', 'Chest', 'Bodyweight'],
        ['Overhead press', 'Shoulders', 'Barbell'], ['Seated dumbbell press', 'Shoulders', 'Dumbbell'], ['Lateral raise', 'Shoulders', 'Dumbbell'],
        ['Rear delt fly', 'Shoulders', 'Cable'], ['Face pull', 'Shoulders', 'Cable'],
        ['Pull-up', 'Back', 'Bodyweight'], ['Weighted pull-up', 'Back', 'Bodyweight'], ['Chin-up', 'Back', 'Bodyweight'], ['Lat pulldown', 'Back', 'Cable'],
        ['Barbell row', 'Back', 'Barbell'], ['Chest-supported row', 'Back', 'Dumbbell'], ['Seated cable row', 'Back', 'Cable'], ['One-arm dumbbell row', 'Back', 'Dumbbell'],
        ['Deadlift', 'Back', 'Barbell'], ['Romanian deadlift', 'Hamstrings', 'Barbell'], ['Back squat', 'Quads', 'Barbell'], ['Front squat', 'Quads', 'Barbell'],
        ['Leg press', 'Quads', 'Machine'], ['Hack squat', 'Quads', 'Machine'], ['Bulgarian split squat', 'Quads', 'Dumbbell'], ['Walking lunge', 'Quads', 'Dumbbell'],
        ['Leg extension', 'Quads', 'Machine'], ['Lying leg curl', 'Hamstrings', 'Machine'], ['Seated leg curl', 'Hamstrings', 'Machine'],
        ['Hip thrust', 'Glutes', 'Barbell'], ['Standing calf raise', 'Calves', 'Machine'], ['Seated calf raise', 'Calves', 'Machine'],
        ['Barbell curl', 'Biceps', 'Barbell'], ['Dumbbell curl', 'Biceps', 'Dumbbell'], ['Hammer curl', 'Biceps', 'Dumbbell'],
        ['Triceps pushdown', 'Triceps', 'Cable'], ['Overhead triceps extension', 'Triceps', 'Cable'], ['Skull crusher', 'Triceps', 'Barbell'],
        ['Hanging leg raise', 'Core', 'Bodyweight'], ['Cable crunch', 'Core', 'Cable'], ['Plank', 'Core', 'Bodyweight'],
        ['Side plank', 'Core', 'Bodyweight'], ['Dead hang', 'Forearms', 'Bodyweight'], ['Farmer carry', 'Full body', 'Dumbbell'],
    ];
    // Held for time rather than counted in reps: [usual hold in seconds, each side].
    $timed = ['Plank' => [45, 0], 'Side plank' => [30, 1], 'Dead hang' => [30, 0], 'Farmer carry' => [40, 0]];
    $ids = [];
    foreach ($list as [$n, $m, $e]) $ids[$n] = db_insert('exercises', ['user_id' => $uid, 'name' => $n, 'muscle' => $m, 'equipment' => $e, 'archived' => 0]);
    // Core work doesn't count toward lifting volume. (The column is missing on a database that hasn't upgraded yet.)
    try { q("UPDATE exercises SET kind = 'core' WHERE user_id = ? AND muscle = 'Core'", [$uid]); } catch (PDOException $e) {}
    try {
        q("UPDATE exercises SET kind = 'carry' WHERE id = ?", [$ids['Farmer carry']]);
        foreach ($timed as $n => [$sec, $side]) q("UPDATE exercises SET measure = 'time', hold_s = ?, per_side = ? WHERE id = ?", [$sec, $side, $ids[$n]]);
    } catch (PDOException $e) {}
    $routines = [
        'Upper A' => ['Bench press', 'Weighted pull-up', 'Overhead press', 'Chest-supported row', 'Lateral raise'],
        'Lower A' => ['Back squat', 'Romanian deadlift', 'Leg press', 'Lying leg curl', 'Standing calf raise'],
        'Upper B' => ['Incline dumbbell press', 'Lat pulldown', 'Seated dumbbell press', 'Seated cable row', 'Triceps pushdown', 'Dumbbell curl'],
        'Lower B' => ['Deadlift', 'Bulgarian split squat', 'Leg extension', 'Seated leg curl', 'Hanging leg raise'],
    ];
    foreach ($routines as $name => $exs) {
        db_insert('routines', ['user_id' => $uid, 'name' => $name, 'exercise_ids' => json_encode(array_map(fn($x) => $ids[$x], $exs))]);
    }
    // The expanded model: fill it in for the list above, then add the newer starters. (Skipped on a
    // database that hasn't upgraded yet; the migration does both.)
    try {
        $up = db()->prepare('UPDATE exercises SET category = ?, measures = ?, load_type = ?, bw_share = ?, equip_list = ?, sides = ?, kind = ? WHERE id = ?');
        foreach (q_all('SELECT * FROM exercises WHERE user_id = ? AND category IS NULL', [$uid]) as $r) {
            $m = exercise_model_from_legacy($r);
            $up->execute([$m['category'], json_encode($m['measures']), $m['load_type'], $m['bw_share'], json_encode($m['equip_list']), $m['sides'], CATEGORY_KIND[$m['category']], $r['id']]);
        }
        add_new_starter_exercises($uid, db());
    } catch (PDOException $e) {}
}

/**
 * Starters for the categories added in version 10: [name, category, muscle, measures, load, equipment, sides, secondary].
 * Added for each person who doesn't already have an exercise by that name.
 */
function new_starter_exercises(): array {
    return [
        ['Assisted pull-up', 'Bodyweight', 'Back', ['reps'], 'assisted', ['Machine'], 'both', ['Biceps']],
        ['Band face pull', 'Strength', 'Shoulders', ['reps'], 'band', ['Resistance band'], 'both', ['Rear delts']],
        ['Band pull-apart', 'Strength', 'Shoulders', ['reps'], 'band', ['Resistance band'], 'both', ['Rear delts']],
        ['Goblet squat', 'Strength', 'Quads', ['reps'], 'external', ['Kettlebell', 'Dumbbell'], 'both', ['Glutes']],
        ['Kettlebell swing', 'Strength', 'Glutes', ['reps'], 'external', ['Kettlebell'], 'both', ['Hamstrings']],
        ['Box jump', 'Plyometric', 'Quads', ['height', 'reps'], 'bodyweight', ['Plyo box'], 'both', ['Glutes', 'Calves']],
        ['Broad jump', 'Plyometric', 'Quads', ['distance', 'reps'], 'bodyweight', ['Bodyweight'], 'both', ['Glutes']],
        ['Medicine ball slam', 'Plyometric', 'Core', ['reps'], 'external', ['Slam ball'], 'both', ['Shoulders']],
        ['Burpee', 'Conditioning', 'Full body', ['reps'], 'bodyweight', ['Bodyweight'], 'both', []],
        ['Sled push', 'Conditioning', 'Quads', ['distance', 'time'], 'external', ['Sled'], 'both', ['Glutes', 'Calves']],
        ['Rower', 'Conditioning', 'Full body', ['calories', 'time'], 'machine', ['Machine'], 'both', ['Back']],
        ['Assault bike', 'Conditioning', 'Full body', ['calories', 'time'], 'machine', ['Machine'], 'both', ['Quads']],
        ['Battle ropes', 'Conditioning', 'Shoulders', ['time'], 'none', ['Battle ropes'], 'both', ['Core']],
        ['Jump rope', 'Conditioning', 'Calves', ['time', 'reps'], 'none', ['Jump rope'], 'both', []],
        ['Agility ladder drill', 'Agility', 'Calves', ['time'], 'none', ['Agility ladder'], 'both', ['Quads']],
        ['Cone shuttle', 'Agility', 'Quads', ['time', 'distance'], 'none', ['Cones'], 'both', ['Hamstrings']],
        ['Heavy bag rounds', 'Combat', 'Full body', ['rounds', 'time'], 'none', ['Heavy bag'], 'both', ['Shoulders', 'Core']],
        ['Shadow boxing', 'Combat', 'Full body', ['rounds', 'time'], 'none', ['Bodyweight'], 'both', ['Shoulders']],
        ['Suitcase carry', 'Carry', 'Core', ['distance', 'time'], 'external', ['Kettlebell', 'Dumbbell'], 'each', ['Forearms']],
        ['Ring row', 'Bodyweight', 'Back', ['reps'], 'bodyweight', ['Rings', 'Suspension trainer'], 'both', ['Biceps']],
        ['Leg press calf raise', 'Strength', 'Calves', ['reps'], 'machine', ['Machine'], 'both', []],
    ];
}

function add_new_starter_exercises(int $uid, PDO $pdo): void {
    $have = array_flip(array_map('strtolower', $pdo->query('SELECT name FROM exercises WHERE user_id = ' . (int) $uid)->fetchAll(PDO::FETCH_COLUMN)));
    $ins = $pdo->prepare('INSERT INTO exercises (user_id, name, muscle, equipment, archived, kind, measure, per_side, category, measures, load_type, bw_share, equip_list, sides, secondary)
        VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    foreach (new_starter_exercises() as [$n, $cat, $mus, $meas, $load, $eq, $sides, $sec]) {
        if (isset($have[strtolower($n)])) continue;
        $legacyEq = in_array($eq[0], EQUIPMENT, true) ? $eq[0] : ($load === 'bodyweight' ? 'Bodyweight' : 'Other');
        $ins->execute([$uid, $n, $mus, $legacyEq, CATEGORY_KIND[$cat], $meas[0] === 'time' && count($meas) === 1 ? 'time' : 'reps', $sides === 'each' ? 1 : 0,
            $cat, json_encode($meas), $load, default_bw_share($n), json_encode($eq), $sides, json_encode($sec)]);
    }
}
