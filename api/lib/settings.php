<?php
// User settings live as one JSON blob on the users row. Units are stored metric.

function default_settings(): array {
    return [
        'units' => 'imperial',           // imperial (lb) or metric (kg)
        'sex' => 'male',                 // used only for the starting expenditure estimate
        'birth_year' => 1985,
        'height_cm' => 180,
        'activity' => 'moderate',        // sedentary | light | moderate | active | very_active
        'initial_expenditure' => null,   // optional manual starting estimate (kcal)
        'goal' => [
            'type' => 'maintain',        // lose | maintain | gain
            'rate_pct' => 0.5,           // % of body weight per week
            'target_kg' => null,
        ],
        'program' => 'coached',          // coached: weekly check-ins set targets; manual: you set them
        'macros' => [
            'protein_g_per_kg' => 2.0,
            'diet' => 'balanced',        // balanced | low_fat | low_carb | keto
        ],
        'manual_targets' => ['kcal' => 2200, 'protein' => 160, 'carbs' => 220, 'fat' => 75],
        'checkin_weekday' => 1,          // 0 = Sunday ... 6 = Saturday
        'meals' => ['Breakfast', 'Lunch', 'Dinner', 'Snacks'],
        'theme' => 'system',             // system | light | dark
        'rest_seconds' => 120,
        'rest_alarm' => [
            'sound' => true,             // play a tone when rest ends (app open)
            'tone' => 'bell',            // bell | whistle | beeps | chime
            'volume' => 0.7,
            'vibrate' => true,           // Android; iPhone web apps can't vibrate
            'notify' => true,            // push to this device when the phone is locked
        ],
        'intro_dismissed' => false,      // hide the Getting started card on Today
        'day_targets' => ['on' => false, 'shift' => 200],  // more calories (as carbs) on lifting days, taken back on rest days
        'game' => ['on' => true, 'rule' => 4, 'record_alerts' => true, 'streak_alert' => true, 'week_alert' => true, 'milestone_alert' => true, 'pace_alert' => true,
                   'follow_schedule' => true, 'deload_light' => true, 'pause_until' => null],
        'desktop' => ['shortcuts' => true, 'side_panels' => true, 'compact' => false],
        'fasting' => function_exists('fasting_defaults') ? fasting_defaults() : [],
        // The deficit card and warnings: warn within warn_kcal (or warn_pct of target), check before logging, and burn adjusted for the week's activity.
        'deficit' => ['warn_mode' => 'kcal', 'warn_kcal' => 500, 'warn_pct' => 10, 'before_log' => true, 'over_burn' => true, 'show_today' => true, 'show_food' => true, 'adjust' => true],
        'schedule' => [
            'show_today' => true,        // the day's scheduled sessions on Today
            'remind_min' => 30,          // default reminder for new scheduled sessions (null: none)
        ],
        'lift_days_goal' => 4,           // lifting sessions per week, for the Train overview
        'body_fat_source' => 'auto',     // auto | tape | scale | manual
        'reminders' => [],               // filled in from default_reminders()
        'nutrient_targets' => [],        // your own daily targets or limits, by nutrient key; blank uses the defaults
        'drinks' => [
            'water_goal_ml' => 2957,     // 100 oz
            'glass_ml' => 237,           // 8 oz
            'bottle_ml' => 710,          // 24 oz
            'caffeine_limit' => 400,     // mg a day
            'caffeine_cutoff' => '14:00',
            'show' => ['water', 'caffeine', 'alcohol'],
            'alcohol_to_log' => true,    // add drink calories to the food log
        ],
        'phases' => [
            'start' => null,             // date the first phase begins
            'items' => [],               // [{id, type, rate_pct, weeks, until_kg, step_kcal}]
        ],
        'health' => [                    // what the Apple Health Shortcut brings in
            'steps' => true, 'energy' => true, 'rhr' => true, 'vo2' => true, 'hrr' => true, 'hr' => true,
        ],
        'step_floor' => null,            // daily step floor; null uses the age-based default
        'max_hr' => null,                // your own max heart rate; null uses 208 - 0.7 x age
        'hr_meds' => false,              // a medication that blunts heart rate (e.g. a beta-blocker): Output leans on effort
        'bands' => default_bands(),      // your resistance bands: [{name, kind: loop|mini, lo_kg, hi_kg}]; "counts as" is the middle
    ];
}

function merge_settings(array $base, array $over): array {
    foreach ($over as $k => $v) {
        if (is_array($v) && isset($base[$k]) && is_array($base[$k]) && array_keys($base[$k]) !== range(0, count($base[$k]) - 1)) {
            $base[$k] = merge_settings($base[$k], $v);
        } else {
            $base[$k] = $v;
        }
    }
    return $base;
}

function default_bands(): array {
    $lb = fn($v) => round($v / 2.20462, 2);
    return [
        ['name' => 'Yellow', 'kind' => 'loop', 'lo_kg' => $lb(5), 'hi_kg' => $lb(15), 'color' => '#F2D24B'],
        ['name' => 'Red', 'kind' => 'loop', 'lo_kg' => $lb(15), 'hi_kg' => $lb(35), 'color' => '#D9443F'],
        ['name' => 'Blue', 'kind' => 'loop', 'lo_kg' => $lb(25), 'hi_kg' => $lb(65), 'color' => '#3B6FC4'],
        ['name' => 'Black', 'kind' => 'loop', 'lo_kg' => $lb(35), 'hi_kg' => $lb(85), 'color' => '#1E2630'],
        ['name' => 'Light', 'kind' => 'mini', 'lo_kg' => $lb(3), 'hi_kg' => $lb(6), 'color' => '#F4D9C9'],
        ['name' => 'Medium', 'kind' => 'mini', 'lo_kg' => $lb(6), 'hi_kg' => $lb(12), 'color' => '#E8A07A'],
        ['name' => 'Heavy', 'kind' => 'mini', 'lo_kg' => $lb(12), 'hi_kg' => $lb(18), 'color' => '#B5562A'],
    ];
}

/** What a band (or several, "Black + Red") counts as in kg: the middle of each band's range, added up. */
function band_kg(array $bands, ?string $text): ?float {
    if (!$text) return null;
    $by = [];
    foreach ($bands as $b) $by[strtolower($b['name'])] = ((float) $b['lo_kg'] + (float) $b['hi_kg']) / 2;
    $sum = 0; $found = false;
    foreach (preg_split('/\s*\+\s*/', $text) as $part) { $k = strtolower(trim($part)); if (isset($by[$k])) { $sum += $by[$k]; $found = true; } }
    return $found ? round($sum, 2) : null;
}

/** The step floor: your own, or by age (9,000 under 60, 7,000 from 60, the middle of the research ranges). */
function step_floor(array $s): int {
    if (!empty($s['step_floor'])) return (int) $s['step_floor'];
    $age = (int) date('Y') - (int) ($s['birth_year'] ?? 1985);
    return $age >= 60 ? 7000 : 9000;
}

function get_settings(int $uid): array {
    $raw = q_val('SELECT settings FROM users WHERE id = ?', [$uid]);
    $saved = $raw ? (json_decode($raw, true) ?: []) : [];
    $s = merge_settings(default_settings(), $saved);
    if (function_exists('clean_reminders')) $s['reminders'] = clean_reminders($s['reminders']);
    return $s;
}

function save_settings(int $uid, array $patch): array {
    $allowed = array_keys(default_settings());
    $patch = array_intersect_key($patch, array_flip($allowed));
    $s = merge_settings(get_settings($uid), $patch);

    // Light validation of the fields that feed calculations.
    $s['units'] = in_array($s['units'], ['imperial', 'metric'], true) ? $s['units'] : 'imperial';
    $s['sex'] = in_array($s['sex'], ['male', 'female'], true) ? $s['sex'] : 'male';
    $s['goal']['type'] = in_array($s['goal']['type'], ['lose', 'maintain', 'gain'], true) ? $s['goal']['type'] : 'maintain';
    $s['goal']['rate_pct'] = max(0, min(1.5, (float) $s['goal']['rate_pct']));
    $s['program'] = in_array($s['program'], ['coached', 'manual'], true) ? $s['program'] : 'coached';
    $s['macros']['protein_g_per_kg'] = max(0.8, min(3.3, (float) $s['macros']['protein_g_per_kg']));
    $s['macros']['diet'] = in_array($s['macros']['diet'], ['balanced', 'low_fat', 'low_carb', 'keto'], true) ? $s['macros']['diet'] : 'balanced';
    $s['checkin_weekday'] = max(0, min(6, (int) $s['checkin_weekday']));
    $s['height_cm'] = max(100, min(250, (float) $s['height_cm']));
    $s['meals'] = array_values(array_slice(array_filter(array_map(fn($m) => mb_substr(trim((string) $m), 0, 32), (array) $s['meals'])), 0, 8)) ?: ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
    $s['rest_seconds'] = max(15, min(600, (int) $s['rest_seconds']));
    $ra = &$s['rest_alarm'];
    $ra['sound'] = (bool) $ra['sound'];
    $ra['tone'] = in_array($ra['tone'], ['bell', 'whistle', 'beeps', 'chime'], true) ? $ra['tone'] : 'bell';
    $ra['volume'] = round(max(0, min(1, (float) $ra['volume'])), 2);
    $ra['vibrate'] = (bool) $ra['vibrate'];
    $ra['notify'] = (bool) $ra['notify'];
    unset($ra);
    $s['intro_dismissed'] = (bool) $s['intro_dismissed'];
    $s['day_targets']['on'] = (bool) $s['day_targets']['on'];
    $s['day_targets']['shift'] = (int) max(50, min(600, (int) $s['day_targets']['shift']));
    foreach (['on', 'record_alerts', 'streak_alert', 'week_alert', 'milestone_alert', 'pace_alert', 'follow_schedule', 'deload_light'] as $k) $s['game'][$k] = (bool) $s['game'][$k];
    $s['game']['rule'] = (int) max(1, min(6, (int) $s['game']['rule']));
    $pu = $s['game']['pause_until'];
    $s['game']['pause_until'] = is_string($pu) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $pu) ? $pu : null;
    foreach (['shortcuts', 'side_panels', 'compact'] as $k) $s['desktop'][$k] = (bool) $s['desktop'][$k];
    if (function_exists('clean_fasting')) $s['fasting'] = clean_fasting($s['fasting'] ?? []);
    $df = &$s['deficit'];
    $df['warn_mode'] = in_array($df['warn_mode'] ?? 'kcal', ['kcal', 'pct'], true) ? $df['warn_mode'] : 'kcal';
    $df['warn_kcal'] = (int) max(0, min(2000, (float) ($df['warn_kcal'] ?? 500)));
    $df['warn_pct'] = (int) max(1, min(50, (float) ($df['warn_pct'] ?? 10)));
    foreach (['before_log', 'over_burn', 'show_today', 'show_food', 'adjust'] as $k) $df[$k] = (bool) ($df[$k] ?? true);
    unset($df);
    $s['schedule']['show_today'] = (bool) $s['schedule']['show_today'];
    $rm = $s['schedule']['remind_min'];
    $s['schedule']['remind_min'] = $rm === null || $rm === '' ? null : (int) max(0, min(1440, (int) $rm));
    $s['lift_days_goal'] = max(0, min(14, (int) $s['lift_days_goal']));
    $s['body_fat_source'] = in_array($s['body_fat_source'], ['auto', 'tape', 'scale', 'manual'], true) ? $s['body_fat_source'] : 'auto';
    $s['reminders'] = clean_reminders($s['reminders']);
    $nt = [];
    foreach ((array) $s['nutrient_targets'] as $k => $v) {
        if (preg_match('/^[a-z0-9_]{2,16}$/', (string) $k) && is_numeric($v) && $v > 0 && $v < 100000) $nt[$k] = round((float) $v, 2);
    }
    $s['nutrient_targets'] = $nt;
    $dr = &$s['drinks'];
    $dr['water_goal_ml'] = max(250, min(8000, (float) $dr['water_goal_ml']));
    $dr['glass_ml'] = max(30, min(2000, (float) $dr['glass_ml']));
    $dr['bottle_ml'] = max(100, min(3000, (float) $dr['bottle_ml']));
    $dr['caffeine_limit'] = max(0, min(2000, (int) $dr['caffeine_limit']));
    $dr['caffeine_cutoff'] = preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string) $dr['caffeine_cutoff']) ? $dr['caffeine_cutoff'] : '14:00';
    $dr['show'] = array_values(array_intersect(['water', 'caffeine', 'alcohol'], (array) $dr['show']));
    $dr['alcohol_to_log'] = (bool) $dr['alcohol_to_log'];
    unset($dr);
    $s['phases'] = clean_phases($s['phases']);
    foreach (['steps', 'energy', 'rhr', 'vo2', 'hrr', 'hr'] as $k) $s['health'][$k] = (bool) ($s['health'][$k] ?? true);
    $s['health'] = array_intersect_key($s['health'], array_flip(['steps', 'energy', 'rhr', 'vo2', 'hrr', 'hr']));
    $s['step_floor'] = $s['step_floor'] === null || $s['step_floor'] === '' ? null : (int) max(1000, min(30000, round((float) $s['step_floor'] / 500) * 500));
    $s['max_hr'] = $s['max_hr'] === null || $s['max_hr'] === '' ? null : (int) max(120, min(230, (int) $s['max_hr']));
    $s['hr_meds'] = (bool) $s['hr_meds'];
    $bands = [];
    foreach (array_slice((array) $s['bands'], 0, 30) as $b) {
        if (!is_array($b) || trim((string) ($b['name'] ?? '')) === '') continue;
        $lo = max(0, min(500, (float) ($b['lo_kg'] ?? 0))); $hi = max($lo, min(500, (float) ($b['hi_kg'] ?? $lo)));
        $bands[] = ['name' => mb_substr(trim((string) $b['name']), 0, 20), 'kind' => ($b['kind'] ?? '') === 'mini' ? 'mini' : 'loop', 'lo_kg' => round($lo, 2), 'hi_kg' => round($hi, 2),
            'color' => preg_match('/^#[0-9A-Fa-f]{6}$/', (string) ($b['color'] ?? '')) ? $b['color'] : '#9AA6B3'];
    }
    $s['bands'] = $bands;
    if (isset($s['goal']['target_kg']) && $s['goal']['target_kg'] !== null) $s['goal']['target_kg'] = max(30, min(300, (float) $s['goal']['target_kg']));

    db_update('users', ['settings' => json_encode($s)], ['id' => $uid]);
    return $s;
}

/** Diet phases run one after another from `start`. A phase ends after `weeks`, or when trend weight reaches `until_kg`, or never (the last one). */
function clean_phases($p): array {
    $p = is_array($p) ? $p : [];
    $start = isset($p['start']) && is_string($p['start']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $p['start']) ? $p['start'] : null;
    $items = [];
    foreach (array_slice((array) ($p['items'] ?? []), 0, 24) as $it) {
        if (!is_array($it)) continue;
        $type = in_array($it['type'] ?? '', ['lose', 'maintain', 'gain', 'break', 'reverse'], true) ? $it['type'] : 'maintain';
        $num = fn($k, $lo, $hi) => isset($it[$k]) && is_numeric($it[$k]) ? max($lo, min($hi, (float) $it[$k])) : null;
        $items[] = [
            'id' => preg_match('/^[a-z0-9]{1,16}$/', (string) ($it['id'] ?? '')) ? $it['id'] : bin2hex(random_bytes(4)),
            'type' => $type,
            'rate_pct' => in_array($type, ['lose', 'gain'], true) ? ($num('rate_pct', 0.05, 1.5) ?? 0.5) : 0,
            'weeks' => ($w = $num('weeks', 1, 104)) === null ? null : (int) round($w),
            'until_kg' => in_array($type, ['lose', 'gain'], true) ? $num('until_kg', 30, 300) : null,
            'step_kcal' => $type === 'reverse' ? (int) ($num('step_kcal', 25, 250) ?? 75) : null,
        ];
    }
    return ['start' => $items ? ($start ?? date('Y-m-d')) : null, 'items' => $items];
}
