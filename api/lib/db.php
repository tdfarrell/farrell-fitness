<?php
// Database access + schema. Works with MySQL/MariaDB (Bluehost) and SQLite (local testing).

function config(): array {
    static $cfg = null;
    if ($cfg === null) {
        $path = ((PHP_SAPI === 'cli' || PHP_SAPI === 'cli-server') && getenv('FF_CONFIG')) ? getenv('FF_CONFIG') : __DIR__ . '/../config.php';
        if (!file_exists($path)) {
            throw new RuntimeException('Not installed: api/config.php is missing. Open /install.php.');
        }
        // The test server swaps config files mid-run; don't let the opcode cache hand back the old one.
        if (PHP_SAPI === 'cli-server' && function_exists('opcache_invalidate')) @opcache_invalidate($path, true);
        $cfg = require $path;
        date_default_timezone_set($cfg['timezone'] ?? 'UTC');
    }
    return $cfg;
}

function db_connect(array $c): PDO {
    if (($c['driver'] ?? 'mysql') === 'sqlite') {
        $dir = dirname($c['sqlite_path']);
        if (!is_dir($dir)) mkdir($dir, 0700, true);
        $pdo = new PDO('sqlite:' . $c['sqlite_path']);
        $pdo->exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    } else {
        $dsn = "mysql:host={$c['host']};dbname={$c['name']};charset=utf8mb4";
        $pdo = new PDO($dsn, $c['user'], $c['pass']);
    }
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->setAttribute(PDO::ATTR_EMULATE_PREPARES, false);
    return $pdo;
}

function db(): PDO {
    static $pdo = null;
    if ($pdo === null) $pdo = db_connect(config()['db']);
    return $pdo;
}

function q(string $sql, array $params = []): PDOStatement {
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}
function q_all(string $sql, array $p = []): array { return q($sql, $p)->fetchAll(); }
function q_one(string $sql, array $p = []): ?array { $r = q($sql, $p)->fetch(); return $r === false ? null : $r; }
function q_val(string $sql, array $p = []) { $r = q($sql, $p)->fetchColumn(); return $r === false ? null : $r; }

function db_insert(string $table, array $data): int {
    $cols = array_keys($data);
    $sql = "INSERT INTO $table (" . implode(',', $cols) . ") VALUES (" . implode(',', array_fill(0, count($cols), '?')) . ")";
    q($sql, array_values($data));
    return (int) db()->lastInsertId();
}

function db_update(string $table, array $data, array $where): int {
    $set = implode(',', array_map(fn($c) => "$c = ?", array_keys($data)));
    $w = implode(' AND ', array_map(fn($c) => "$c = ?", array_keys($where)));
    return q("UPDATE $table SET $set WHERE $w", array_merge(array_values($data), array_values($where)))->rowCount();
}

/** Portable upsert: $key columns identify the row. Returns the row id if the table has one. */
function db_upsert(string $table, array $key, array $data) {
    $w = implode(' AND ', array_map(fn($c) => "$c = ?", array_keys($key)));
    $existing = q_one("SELECT * FROM $table WHERE $w", array_values($key));
    if ($existing) {
        if ($data) db_update($table, $data, $key);
        return $existing['id'] ?? null;
    }
    return db_insert($table, array_merge($key, $data));
}

function schema_sql(string $driver): array {
    $pk = $driver === 'sqlite' ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'INT AUTO_INCREMENT PRIMARY KEY';
    $tail = $driver === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $t = [
        "users (
            id $pk,
            username VARCHAR(80) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            settings TEXT,
            created_at INT NOT NULL
        )",
        "auth_tokens (
            id $pk,
            user_id INT NOT NULL,
            selector VARCHAR(32) NOT NULL UNIQUE,
            validator_hash VARCHAR(64) NOT NULL,
            expires_at INT NOT NULL
        )",
        "login_attempts (
            id $pk,
            ip VARCHAR(64) NOT NULL,
            ts INT NOT NULL
        )",
        "foods (
            id $pk,
            user_id INT NOT NULL,
            source VARCHAR(16) NOT NULL,
            source_id VARCHAR(64) NOT NULL,
            name VARCHAR(255) NOT NULL,
            brand VARCHAR(255),
            barcode VARCHAR(32),
            kcal DOUBLE NOT NULL DEFAULT 0,
            protein DOUBLE NOT NULL DEFAULT 0,
            carbs DOUBLE NOT NULL DEFAULT 0,
            fat DOUBLE NOT NULL DEFAULT 0,
            fiber DOUBLE,
            sugar DOUBLE,
            sodium DOUBLE,
            portions TEXT,
            recipe TEXT,
            archived INT NOT NULL DEFAULT 0,
            use_count INT NOT NULL DEFAULT 0,
            last_used_at INT,
            created_at INT NOT NULL,
            UNIQUE (user_id, source, source_id)
        )",
        "diary_entries (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            meal VARCHAR(32) NOT NULL,
            food_id INT,
            name VARCHAR(255) NOT NULL,
            brand VARCHAR(255),
            grams DOUBLE,
            quantity DOUBLE NOT NULL DEFAULT 1,
            portion_label VARCHAR(120),
            kcal DOUBLE NOT NULL DEFAULT 0,
            protein DOUBLE NOT NULL DEFAULT 0,
            carbs DOUBLE NOT NULL DEFAULT 0,
            fat DOUBLE NOT NULL DEFAULT 0,
            fiber DOUBLE,
            created_at INT NOT NULL
        )",
        "days (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'auto',
            note TEXT,
            UNIQUE (user_id, date)
        )",
        "weights (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            weight_kg DOUBLE NOT NULL,
            body_fat DOUBLE,
            UNIQUE (user_id, date)
        )",
        "exercises (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(120) NOT NULL,
            muscle VARCHAR(60),
            equipment VARCHAR(60),
            archived INT NOT NULL DEFAULT 0
        )",
        "routines (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(120) NOT NULL,
            exercise_ids TEXT NOT NULL
        )",
        "workouts (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            name VARCHAR(120) NOT NULL,
            notes TEXT,
            duration_min INT,
            created_at INT NOT NULL
        )",
        "workout_sets (
            id $pk,
            workout_id INT NOT NULL,
            exercise_id INT NOT NULL,
            position INT NOT NULL DEFAULT 0,
            reps INT,
            weight_kg DOUBLE,
            rpe DOUBLE,
            warmup INT NOT NULL DEFAULT 0
        )",
        "checkins (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            expenditure DOUBLE NOT NULL,
            trend_kg DOUBLE,
            kcal INT NOT NULL,
            protein INT NOT NULL,
            carbs INT NOT NULL,
            fat INT NOT NULL,
            detail TEXT,
            UNIQUE (user_id, date)
        )",
        "whoop_tokens (
            id $pk,
            user_id INT NOT NULL UNIQUE,
            whoop_user_id VARCHAR(32),
            access_token TEXT NOT NULL,
            refresh_token TEXT,
            expires_at INT NOT NULL,
            last_sync_at INT
        )",
        "whoop_daily (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            cycle_id VARCHAR(40),
            strain DOUBLE,
            kcal DOUBLE,
            avg_hr INT,
            max_hr INT,
            recovery INT,
            hrv DOUBLE,
            rhr INT,
            spo2 DOUBLE,
            skin_temp DOUBLE,
            sleep_perf INT,
            sleep_eff DOUBLE,
            sleep_consistency INT,
            sleep_hours DOUBLE,
            sleep_need_hours DOUBLE,
            sleep_light DOUBLE,
            sleep_deep DOUBLE,
            sleep_rem DOUBLE,
            resp_rate DOUBLE,
            UNIQUE (user_id, date)
        )",
        "whoop_workouts (
            id $pk,
            user_id INT NOT NULL,
            whoop_id VARCHAR(40) NOT NULL,
            date VARCHAR(10) NOT NULL,
            sport VARCHAR(80),
            start_at VARCHAR(30),
            end_at VARCHAR(30),
            strain DOUBLE,
            kcal DOUBLE,
            avg_hr INT,
            max_hr INT,
            UNIQUE (user_id, whoop_id)
        )",
        "meta (
            k VARCHAR(40) NOT NULL PRIMARY KEY,
            v VARCHAR(255)
        )",
        "meal_plans (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(80) NOT NULL,
            items TEXT NOT NULL,
            position INT NOT NULL DEFAULT 0,
            updated_at INT NOT NULL
        )",
        "cardio (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            start_time VARCHAR(5),
            activity VARCHAR(40) NOT NULL,
            duration_s INT,
            distance_m DOUBLE,
            avg_hr INT,
            max_hr INT,
            elevation_m DOUBLE,
            effort INT,
            kcal DOUBLE,
            reps INT,
            notes TEXT,
            whoop_id VARCHAR(40),
            created_at INT NOT NULL
        )",
        "health_items (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(120) NOT NULL,
            dose VARCHAR(80),
            kind VARCHAR(16) NOT NULL DEFAULT 'supplement',
            time_of_day VARCHAR(16) NOT NULL DEFAULT 'morning',
            supply INT,
            active INT NOT NULL DEFAULT 1,
            position INT NOT NULL DEFAULT 0,
            created_at INT NOT NULL
        )",
        "health_doses (
            id $pk,
            user_id INT NOT NULL,
            item_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            taken_at INT NOT NULL,
            UNIQUE (item_id, date)
        )",
        "labs (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            marker VARCHAR(80) NOT NULL,
            value DOUBLE NOT NULL,
            unit VARCHAR(24),
            ref_low DOUBLE,
            ref_high DOUBLE,
            note VARCHAR(255)
        )",
        "glucose (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            time VARCHAR(5),
            mg_dl DOUBLE NOT NULL,
            context VARCHAR(24),
            note VARCHAR(255),
            created_at INT NOT NULL
        )",
        "measurements (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            kind VARCHAR(24) NOT NULL,
            value DOUBLE NOT NULL,
            value2 DOUBLE,
            note VARCHAR(255),
            UNIQUE (user_id, date, kind)
        )",
        "habits (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(80) NOT NULL,
            slot VARCHAR(16) NOT NULL DEFAULT 'day',
            kind VARCHAR(16) NOT NULL DEFAULT 'check',
            target DOUBLE,
            active INT NOT NULL DEFAULT 1,
            position INT NOT NULL DEFAULT 0,
            created_at INT NOT NULL
        )",
        "habit_logs (
            id $pk,
            user_id INT NOT NULL,
            habit_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            done INT NOT NULL DEFAULT 0,
            value DOUBLE,
            UNIQUE (habit_id, date)
        )",
        "journal (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            mood INT,
            energy INT,
            stress INT,
            body TEXT,
            tags TEXT,
            context TEXT,
            updated_at INT NOT NULL,
            UNIQUE (user_id, date)
        )",
        // Added in schema version 3.
        "med_doses (
            id $pk,
            user_id INT NOT NULL,
            item_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            slot INT NOT NULL DEFAULT 0,
            taken_at INT NOT NULL,
            UNIQUE (item_id, date, slot)
        )",
        "progress_photos (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            pose VARCHAR(8) NOT NULL,
            file VARCHAR(80) NOT NULL,
            thumb VARCHAR(80),
            width INT,
            height INT,
            created_at INT NOT NULL,
            UNIQUE (user_id, date, pose)
        )",
        "push_subscriptions (
            id $pk,
            user_id INT NOT NULL,
            endpoint_hash VARCHAR(64) NOT NULL UNIQUE,
            endpoint TEXT NOT NULL,
            p256dh VARCHAR(160) NOT NULL,
            auth VARCHAR(48) NOT NULL,
            device VARCHAR(120),
            created_at INT NOT NULL,
            last_ok_at INT
        )",
        "reminder_log (
            id $pk,
            user_id INT NOT NULL,
            rkey VARCHAR(80) NOT NULL,
            date VARCHAR(10) NOT NULL,
            sent_at INT NOT NULL,
            UNIQUE (user_id, rkey, date)
        )",
        "sync_keys (
            id $pk,
            user_id INT NOT NULL,
            key_hash VARCHAR(64) NOT NULL UNIQUE,
            created_at INT NOT NULL,
            last_used_at INT,
            uses INT NOT NULL DEFAULT 0
        )",
        // Added in schema version 4.
        "drinks (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            kind VARCHAR(16) NOT NULL,
            amount DOUBLE NOT NULL,
            label VARCHAR(60),
            kcal DOUBLE,
            diary_entry_id INT,
            logged_at INT NOT NULL
        )",
        // Added in schema version 5: a pending rest timer push, one per device.
        "rest_alarms (
            id $pk,
            user_id INT NOT NULL,
            endpoint_hash VARCHAR(64) NOT NULL UNIQUE,
            fire_at INT NOT NULL,
            token VARCHAR(32) NOT NULL,
            title VARCHAR(120),
            body VARCHAR(255),
            url VARCHAR(80),
            created_at INT NOT NULL
        )",
        // Added in schema version 7: stretching and the workout schedule.
        "stretches (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(80) NOT NULL,
            area VARCHAR(24) NOT NULL,
            hold_s INT NOT NULL DEFAULT 30,
            per_side INT NOT NULL DEFAULT 0,
            reps INT,
            cue VARCHAR(255),
            custom INT NOT NULL DEFAULT 0,
            archived INT NOT NULL DEFAULT 0
        )",
        "stretch_routines (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(80) NOT NULL,
            items TEXT NOT NULL,
            attach TEXT,
            position INT NOT NULL DEFAULT 0
        )",
        "stretch_sessions (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            routine_id INT,
            name VARCHAR(80) NOT NULL,
            duration_s INT NOT NULL,
            stretches INT NOT NULL DEFAULT 0,
            created_at INT NOT NULL
        )",
        "workout_schedule (
            id $pk,
            user_id INT NOT NULL,
            kind VARCHAR(16) NOT NULL,
            ref_id INT,
            activity VARCHAR(40),
            setting VARCHAR(16),
            title VARCHAR(80),
            detail VARCHAR(80),
            repeat_kind VARCHAR(8) NOT NULL DEFAULT 'weekly',
            weekdays VARCHAR(40),
            every_n INT NOT NULL DEFAULT 1,
            start_date VARCHAR(10) NOT NULL,
            end_date VARCHAR(10),
            time VARCHAR(5),
            remind_min INT,
            warmup_id INT,
            cooldown_id INT,
            exceptions TEXT,
            created_at INT NOT NULL
        )",
        // Added in schema version 9: daily numbers and heart rate from Apple Health, sent by the iPhone Shortcut.
        "health_daily (
            id $pk,
            user_id INT NOT NULL,
            date VARCHAR(10) NOT NULL,
            steps INT,
            active_kcal DOUBLE,
            exercise_min DOUBLE,
            rhr DOUBLE,
            vo2max DOUBLE,
            hrr DOUBLE,
            updated_at INT NOT NULL,
            UNIQUE (user_id, date)
        )",
        "hr_minutes (
            id $pk,
            user_id INT NOT NULL,
            ts INT NOT NULL,
            bpm INT NOT NULL,
            UNIQUE (user_id, ts)
        )",
        "training_blocks (
            id $pk,
            user_id INT NOT NULL,
            name VARCHAR(120) NOT NULL,
            start_date VARCHAR(10) NOT NULL,
            weeks INT NOT NULL,
            deload VARCHAR(12) NOT NULL DEFAULT 'last',
            deload_style VARCHAR(12) NOT NULL DEFAULT 'both',
            add_pct DOUBLE NOT NULL DEFAULT 2.5,
            add_sets INT NOT NULL DEFAULT 0,
            max_sets INT NOT NULL DEFAULT 5,
            early INT NOT NULL DEFAULT 1,
            routine_ids TEXT,
            deload_from VARCHAR(10),
            ended_on VARCHAR(10),
            created_at INT NOT NULL
        )",
        "goals (
            id $pk,
            user_id INT NOT NULL,
            kind VARCHAR(12) NOT NULL,
            metric VARCHAR(32) NOT NULL,
            ref VARCHAR(80),
            name VARCHAR(120) NOT NULL,
            unit VARCHAR(16),
            start_value DOUBLE,
            target DOUBLE,
            threshold DOUBLE,
            per_week DOUBLE,
            start_date VARCHAR(10) NOT NULL,
            end_date VARCHAR(10),
            counts INT NOT NULL DEFAULT 1,
            show_today INT NOT NULL DEFAULT 1,
            status VARCHAR(12) NOT NULL DEFAULT 'active',
            finished_on VARCHAR(10),
            sort INT NOT NULL DEFAULT 0,
            created_at INT NOT NULL
        )",
        "game_weeks (
            id $pk,
            user_id INT NOT NULL,
            week VARCHAR(10) NOT NULL,
            met INT NOT NULL,
            total INT NOT NULL,
            needed INT NOT NULL,
            detail TEXT,
            UNIQUE (user_id, week)
        )",
        "milestones (
            id $pk,
            user_id INT NOT NULL,
            mkey VARCHAR(64) NOT NULL,
            date VARCHAR(10) NOT NULL,
            detail TEXT,
            seen INT NOT NULL DEFAULT 0,
            UNIQUE (user_id, mkey)
        )",
        // Added in schema version 17: fasts, timed, scheduled or added by hand. end_at is null while one runs.
        "fasts (
            id $pk,
            user_id INT NOT NULL,
            start_at INT NOT NULL,
            end_at INT,
            target_min INT NOT NULL,
            plan VARCHAR(16) NOT NULL,
            source VARCHAR(10) NOT NULL,
            sched_key VARCHAR(10),
            note VARCHAR(200),
            notified VARCHAR(40) NOT NULL DEFAULT '',
            created_at INT NOT NULL
        )",
        // Added in schema version 15: the private calendar subscription link.
        "calendar_feeds (
            id $pk,
            user_id INT NOT NULL UNIQUE,
            token VARCHAR(64) NOT NULL UNIQUE,
            options TEXT,
            created_at INT NOT NULL,
            last_used_at INT,
            uses INT NOT NULL DEFAULT 0
        )",
    ];
    $sql = array_map(fn($x) => "CREATE TABLE IF NOT EXISTS $x$tail", $t);
    $idx = [
        'diary_user_date' => 'diary_entries (user_id, date)',
        'workouts_user_date' => 'workouts (user_id, date)',
        'sets_workout' => 'workout_sets (workout_id)',
        'foods_barcode' => 'foods (user_id, barcode)',
        'cardio_user_date' => 'cardio (user_id, date)',
        'doses_user_date' => 'health_doses (user_id, date)',
        'labs_user_date' => 'labs (user_id, date)',
        'glucose_user_date' => 'glucose (user_id, date)',
        'habit_logs_user_date' => 'habit_logs (user_id, date)',
        'med_doses_user_date' => 'med_doses (user_id, date)',
        'reminder_log_date' => 'reminder_log (date)',
        'drinks_user_date' => 'drinks (user_id, date)',
        'stretch_sessions_user_date' => 'stretch_sessions (user_id, date)',
        'schedule_user' => 'workout_schedule (user_id)',
        'goals_user' => 'goals (user_id)',
        'blocks_user' => 'training_blocks (user_id)',
    ];
    foreach ($idx as $name => $on) {
        $sql[] = $driver === 'sqlite' ? "CREATE INDEX IF NOT EXISTS $name ON $on" : "CREATE INDEX $name ON $on";
    }
    return $sql;
}

// Bump when the schema changes. Existing databases are brought up to date on the next request.
const SCHEMA_VERSION = 17;

/** Columns added after the first release: [table, column, type]. */
function added_columns(): array {
    return [
        ['whoop_daily', 'step_count', 'INT'],
        ['whoop_workouts', 'distance_m', 'DOUBLE'],
        ['whoop_workouts', 'altitude_gain_m', 'DOUBLE'],
        ['whoop_workouts', 'zones', 'TEXT'],
        ['whoop_workouts', 'percent_recorded', 'DOUBLE'],
        // Version 3: medication schedules, and where a weigh-in came from.
        ['health_items', 'frequency', "VARCHAR(16) NOT NULL DEFAULT 'daily'"],
        ['health_items', 'schedule', 'TEXT'],
        ['health_items', 'remind', 'INT NOT NULL DEFAULT 1'],
        ['health_items', 'refill_remind', 'INT NOT NULL DEFAULT 1'],
        ['weights', 'source', 'VARCHAR(16)'],
        // Version 4: micronutrients, and more than one user.
        ['foods', 'micros', 'TEXT'],
        ['diary_entries', 'micros', 'TEXT'],
        ['users', 'display_name', 'VARCHAR(80)'],
        ['users', 'is_admin', 'INT NOT NULL DEFAULT 0'],
        ['users', 'disabled', 'INT NOT NULL DEFAULT 0'],
        ['users', 'must_change_pw', 'INT NOT NULL DEFAULT 0'],
        ['users', 'last_seen_at', 'INT'],
        // Version 16: how long a scheduled session takes, in minutes.
        ['workout_schedule', 'duration_min', 'INT'],
        // Version 17: a goal's own reward, and whether its finish has been celebrated.
        ['goals', 'reward', 'VARCHAR(120)'],
        ['goals', 'celebrated', 'INT NOT NULL DEFAULT 0'],
        ['users', 'session_epoch', 'INT NOT NULL DEFAULT 0'],
        // Version 6: exercise type, planned sets in routines, session effort, and where cardio was done.
        ['exercises', 'kind', "VARCHAR(16) NOT NULL DEFAULT 'lift'"],
        ['routines', 'plan', 'TEXT'],
        ['workouts', 'effort', 'INT'],
        ['cardio', 'setting', 'VARCHAR(16)'],
        ['cardio', 'incline_pct', 'DOUBLE'],
        ['cardio', 'laps', 'INT'],
        ['cardio', 'lap_m', 'DOUBLE'],
        ['cardio', 'lap_times', 'TEXT'],
        ['cardio', 'resistance', 'DOUBLE'],
        ['cardio', 'cadence', 'INT'],
        ['cardio', 'watts', 'INT'],
        // Version 8: exercises tracked by time (planks, carries), with a usual hold and each-side holds.
        ['exercises', 'measure', "VARCHAR(8) NOT NULL DEFAULT 'reps'"],
        ['exercises', 'hold_s', 'INT'],
        ['exercises', 'per_side', 'INT NOT NULL DEFAULT 0'],
        ['workout_sets', 'duration_s', 'INT'],
        ['workout_sets', 'side', 'VARCHAR(1)'],
        // Version 9: when a workout started, to line it up with watch heart rate and meals.
        ['workouts', 'started_at', 'INT'],
        // Version 10: the expanded exercise model (categories, what each set records, load types, many
        // pieces of equipment, muscles worked, sides), more set fields, workout blocks, activity details.
        ['exercises', 'category', 'VARCHAR(16)'],
        ['exercises', 'measures', 'VARCHAR(40)'],
        ['exercises', 'load_type', 'VARCHAR(12)'],
        ['exercises', 'bw_share', 'DOUBLE'],
        ['exercises', 'equip_list', 'TEXT'],
        ['exercises', 'secondary', 'TEXT'],
        ['exercises', 'sides', 'VARCHAR(12)'],
        ['exercises', 'rep_lo', 'INT'],
        ['exercises', 'rep_hi', 'INT'],
        ['workout_sets', 'distance_m', 'DOUBLE'],
        ['workout_sets', 'kcal', 'DOUBLE'],
        ['workout_sets', 'height_cm', 'DOUBLE'],
        ['workout_sets', 'band', 'VARCHAR(40)'],
        ['workout_sets', 'level', 'DOUBLE'],
        ['workout_sets', 'rounds', 'INT'],
        ['workout_sets', 'block', 'VARCHAR(4)'],
        ['workouts', 'blocks', 'TEXT'],
        ['cardio', 'detail', 'TEXT'],
        // Version 11: how much of a food is ultra-processed (NOVA group 4 from Open Food Facts = 1, groups
        // 1 to 3 = 0, a recipe = the calorie-weighted share of its ingredients, unknown = null).
        ['foods', 'upf', 'DOUBLE'],
        // Version 13: circuits. A set's round within a timed block, the equipment it was done with, and
        // circuits saved in routines.
        ['workout_sets', 'round_no', 'INT'],
        ['workout_sets', 'equipment', 'VARCHAR(40)'],
        ['routines', 'blocks', 'TEXT'],
        ['diary_entries', 'upf', 'DOUBLE'],
    ];
}

function run_schema(PDO $pdo, string $driver): void {
    foreach (schema_sql($driver) as $s) {
        try { $pdo->exec($s); }
        catch (PDOException $e) {
            // MySQL has no CREATE INDEX IF NOT EXISTS; ignore "duplicate key name".
            if (stripos($s, 'CREATE INDEX') === 0 && str_contains($e->getMessage(), 'Duplicate')) continue;
            throw $e;
        }
    }
    foreach (added_columns() as [$table, $col, $type]) {
        try { $pdo->exec("ALTER TABLE $table ADD COLUMN $col $type"); }
        catch (PDOException $e) {
            // Already there (fresh install, or a migration that ran before).
            if (stripos($e->getMessage(), 'duplicate') !== false) continue;
            throw $e;
        }
    }
    $st = $pdo->prepare('SELECT v FROM meta WHERE k = ?');
    $st->execute(['schema_version']);
    $had = $st->fetchColumn();
    migrate_data($pdo, $had === false ? 1 : (int) $had);
    if ($had === false) $pdo->prepare('INSERT INTO meta (k, v) VALUES (?, ?)')->execute(['schema_version', (string) SCHEMA_VERSION]);
    else $pdo->prepare('UPDATE meta SET v = ? WHERE k = ?')->execute([(string) SCHEMA_VERSION, 'schema_version']);
}

/** Moves data into new shapes. Runs once, after the tables and columns exist. */
function migrate_data(PDO $pdo, int $from): void {
    if ($from < 3) {
        // Doses were one per item per day; now each scheduled dose has a slot. Old rows become slot 0.
        $exists = $pdo->query("SELECT COUNT(*) FROM med_doses")->fetchColumn();
        if ((int) $exists === 0) {
            try {
                $pdo->exec('INSERT INTO med_doses (user_id, item_id, date, slot, taken_at) SELECT user_id, item_id, date, 0, taken_at FROM health_doses');
            } catch (PDOException $e) { /* no old doses table on a fresh install */ }
        }
    }
    if ($from < 4) {
        // Before version 4 there was one user. They become the first admin.
        $first = $pdo->query('SELECT MIN(id) FROM users')->fetchColumn();
        $admins = (int) $pdo->query('SELECT COUNT(*) FROM users WHERE is_admin = 1')->fetchColumn();
        if ($first && !$admins) $pdo->prepare('UPDATE users SET is_admin = 1 WHERE id = ?')->execute([(int) $first]);
    }
    if ($from < 6) {
        // Equipment was free text; map what's there onto the list. Core exercises get the core type.
        $up = $pdo->prepare('UPDATE exercises SET equipment = ? WHERE id = ?');
        foreach ($pdo->query('SELECT id, equipment FROM exercises WHERE equipment IS NOT NULL')->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $n = normalize_equipment($r['equipment']);
            if ($n !== $r['equipment']) $up->execute([$n, $r['id']]);
        }
        $pdo->exec("UPDATE exercises SET kind = 'core' WHERE LOWER(muscle) IN ('core', 'abs', 'abdominals')");
    }
    if ($from < 7) {
        // The starter "Stretch" habit (minutes) now ticks itself from stretching sessions.
        $pdo->exec("UPDATE habits SET kind = 'mobility' WHERE kind = 'minutes' AND LOWER(name) IN ('stretch', 'stretching', 'mobility')");
    }
    if ($from < 8) {
        // Planks are held for time. Only ones never logged with reps switch over, so past entries still read right.
        $pdo->exec("UPDATE exercises SET measure = 'time', hold_s = 45 WHERE LOWER(name) = 'plank'
            AND id NOT IN (SELECT exercise_id FROM workout_sets WHERE reps IS NOT NULL)");
    }
    if ($from < 9) {
        // Past workouts get a start time from when they were saved, less their length.
        $pdo->exec('UPDATE workouts SET started_at = created_at - COALESCE(duration_min, 60) * 60 WHERE started_at IS NULL');
    }
    if ($from < 12 && $from >= 1) {
        // WHOOP days were filed under the date each cycle started (often the night before), so
        // today's recovery, strain and steps landed on yesterday and some days overwrote others.
        // For connected accounts, clear the copied WHOOP days and re-read a year with the fixed dates on
        // the next sync. Accounts without a connection can't re-read, so theirs stay. Workouts were always
        // dated correctly and stay.
        $pdo->exec('DELETE FROM whoop_daily WHERE user_id IN (SELECT user_id FROM whoop_tokens)');
        $pdo->exec('UPDATE whoop_tokens SET last_sync_at = 0');
    }
    if ($from < 10) {
        // Every exercise gets a category, what its sets record, a load type, an equipment list and sides.
        $up = $pdo->prepare('UPDATE exercises SET category = ?, measures = ?, load_type = ?, bw_share = ?, equip_list = ?, sides = ?, kind = ? WHERE id = ?');
        foreach ($pdo->query('SELECT * FROM exercises WHERE category IS NULL')->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $m = exercise_model_from_legacy($r);
            $up->execute([$m['category'], json_encode($m['measures']), $m['load_type'], $m['bw_share'], json_encode($m['equip_list']), $m['sides'], CATEGORY_KIND[$m['category']], $r['id']]);
        }
        // New starter exercises for the new categories, for everyone who doesn't have them yet.
        if (function_exists('add_new_starter_exercises')) {
            foreach ($pdo->query('SELECT id FROM users')->fetchAll(PDO::FETCH_COLUMN) as $uid) add_new_starter_exercises((int) $uid, $pdo);
        }
    }
    if ($from < 17) {
        // Goals finished before rewards existed don't get a finish sheet now.
        $pdo->exec("UPDATE goals SET celebrated = 1 WHERE status != 'active'");
    }
    if ($from < 16 && function_exists('schedule_default_minutes')) {
        // Scheduled sessions get a length once, from your recent workouts or the routine's time.
        $up = $pdo->prepare('UPDATE workout_schedule SET duration_min = ? WHERE id = ?');
        foreach ($pdo->query('SELECT id, user_id, kind, ref_id FROM workout_schedule WHERE duration_min IS NULL')->fetchAll(PDO::FETCH_ASSOC) as $r)
            $up->execute([schedule_default_minutes((int) $r['user_id'], $r['kind'], $r['ref_id'] === null ? null : (int) $r['ref_id'], $pdo), $r['id']]);
    }
}

const EQUIPMENT = ['Barbell', 'Dumbbell', 'Kettlebell', 'Machine', 'Cable', 'Resistance band', 'Bodyweight', 'Smith machine', 'EZ bar', 'Trap bar', 'Other'];
const EXERCISE_KINDS = ['lift', 'plyo', 'core', 'carry', 'olympic', 'mobility', 'other'];

/* The expanded exercise model (version 10). */
const EXERCISE_CATEGORIES = ['Strength', 'Bodyweight', 'Plyometric', 'Olympic', 'Core', 'Carry', 'Conditioning', 'Agility', 'Combat', 'Mobility'];
/** What each category means for the older type field: only Strength and Olympic count toward weight volume. */
const CATEGORY_KIND = ['Strength' => 'lift', 'Bodyweight' => 'other', 'Plyometric' => 'plyo', 'Olympic' => 'olympic', 'Core' => 'core', 'Carry' => 'carry',
    'Conditioning' => 'other', 'Agility' => 'other', 'Combat' => 'other', 'Mobility' => 'mobility'];
/** What a set can record. An exercise records one or two of these. */
const SET_MEASURES = ['reps', 'time', 'distance', 'calories', 'height', 'rounds'];
/** How the load on a set is given: weight, your bodyweight, bodyweight plus a vest, assistance taken off, a band, or a machine's pin number. */
const LOAD_TYPES = ['external', 'bodyweight', 'bw_plus', 'assisted', 'band', 'machine', 'none'];
const EQUIPMENT_ALL = ['Barbell', 'Dumbbell', 'Kettlebell', 'EZ bar', 'Trap bar', 'Smith machine', 'Machine', 'Cable', 'Resistance band', 'Mini band',
    'Suspension trainer', 'Pull-up bar', 'Dip station', 'Rings', 'Weight vest', 'Dip belt', 'Bench', 'Plyo box', 'Medicine ball', 'Slam ball', 'Sandbag', 'Weight plate',
    'Sled', 'Battle ropes', 'Jump rope', 'Agility ladder', 'Cones', 'Hurdles', 'Heavy bag', 'Landmine', 'Bodyweight', 'Foam roller', 'Other'];
const EXERCISE_SIDES = ['both', 'each', 'alternating'];
const EXERCISE_COLS = 'id, name, muscle, equipment, kind, measure, hold_s, per_side, category, measures, load_type, bw_share, equip_list, secondary, sides, rep_lo, rep_hi';
const BLOCK_FORMATS = ['straight', 'superset', 'circuit', 'emom', 'amrap', 'intervals', 'rounds', 'fortime', 'stations'];

/** The new model for an exercise saved before version 10. */
function exercise_model_from_legacy(array $r): array {
    $name = strtolower($r['name'] ?? '');
    $equip = $r['equipment'] ?? null;
    $kind = $r['kind'] ?? 'lift';
    $timed = ($r['measure'] ?? 'reps') === 'time';
    $bw = $equip === 'Bodyweight';
    $category = ['lift' => $bw ? 'Bodyweight' : 'Strength', 'plyo' => 'Plyometric', 'core' => 'Core', 'carry' => 'Carry', 'olympic' => 'Olympic', 'mobility' => 'Mobility', 'other' => 'Conditioning'][$kind] ?? 'Strength';
    $load = $bw ? (str_contains($name, 'weighted') ? 'bw_plus' : 'bodyweight') : ($equip === 'Resistance band' ? 'band' : 'external');
    if ($timed && $bw) $load = 'bodyweight';
    $list = $equip && $equip !== 'Other' ? [$equip] : [];
    if ($bw) {
        $list = [];
        if (preg_match('/pull-?up|chin-?up|hang/', $name)) $list[] = 'Pull-up bar';
        if (str_contains($name, 'dip')) $list[] = 'Dip station';
        if ($load === 'bw_plus') $list[] = str_contains($name, 'dip') ? 'Dip belt' : 'Weight vest';
        if (!$list) $list[] = 'Bodyweight';
    }
    return ['category' => $category, 'measures' => [$timed ? 'time' : 'reps'], 'load_type' => $load, 'bw_share' => default_bw_share($name),
        'equip_list' => $list, 'sides' => !empty($r['per_side']) ? 'each' : 'both'];
}

/** Share of bodyweight moved, for bodyweight volume: about 65% in a push-up, all of it in a pull-up or dip. */
function default_bw_share(string $name): float {
    $n = strtolower($name);
    if (preg_match('/push-?up|press-?up/', $n)) return 0.65;
    if (preg_match('/pull-?up|chin-?up|dip|muscle-?up|hang/', $n)) return 1.0;
    if (preg_match('/squat|lunge|step-?up|pistol|jump/', $n)) return 0.85;
    if (preg_match('/plank|crunch|sit-?up|leg raise/', $n)) return 0.5;
    return 0.7;
}

/** Free-text equipment onto the fixed list (null for blank). */
function normalize_equipment($text): ?string {
    $t = strtolower(trim((string) $text));
    if ($t === '') return null;
    foreach (EQUIPMENT as $e) if ($t === strtolower($e)) return $e;
    $map = ['/smith/' => 'Smith machine', '/\bez\b|ez[- ]?bar|ez curl/' => 'EZ bar', '/trap|hex/' => 'Trap bar', '/kettle|\bkb\b/' => 'Kettlebell',
        '/dumb|\bdb\b/' => 'Dumbbell', '/barbell|\bbb\b|\bbar\b/' => 'Barbell', '/cable|pulley/' => 'Cable', '/band/' => 'Resistance band',
        '/body ?weight|\bbw\b|none|pull-?up bar|rings|dip/' => 'Bodyweight', '/machine|sled|hammer strength|selectorized/' => 'Machine'];
    foreach ($map as $re => $e) if (preg_match($re, $t)) return $e;
    return 'Other';
}

/** Lifting volume counts lifts and Olympic lifts; jumps, core, carries and mobility would only inflate it. */
function kind_in_volume(?string $kind): bool { return in_array($kind ?? 'lift', ['lift', 'olympic'], true); }

/** Brings an existing database up to SCHEMA_VERSION. Cheap when it's already current. */
function ensure_schema(): void {
    try { $v = (int) q_val("SELECT v FROM meta WHERE k = 'schema_version'"); }
    catch (PDOException $e) { $v = 1; } // meta table doesn't exist yet: first release
    if ($v >= SCHEMA_VERSION) return;
    run_schema(db(), config()['db']['driver'] ?? 'mysql');
}
