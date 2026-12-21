<?php
// Calendar sync: a private subscription link (an .ics feed) that Google, Apple or Outlook can add as a
// calendar. The feed is read-only; the calendar refreshes on the other app's own schedule. The link's
// secret is kept so the Settings screen can show and copy it again; "Make a new link" replaces it.

const CALENDAR_DEFAULTS = ['strength' => true, 'cardio' => true, 'stretch' => false, 'past' => true, 'blocks' => true];
const CALENDAR_PAST_DAYS = 56;     // logged sessions this far back
const CALENDAR_AHEAD_DAYS = 182;   // planned sessions this far ahead
const CALENDAR_MINUTES = ['strength' => 60, 'cardio' => 45, 'stretch' => 15];

function calendar_row(int $uid): ?array {
    return q_one('SELECT * FROM calendar_feeds WHERE user_id = ?', [$uid]) ?: null;
}

function calendar_options(?array $row): array {
    $saved = $row ? (json_decode($row['options'] ?? '{}', true) ?: []) : [];
    $out = [];
    foreach (CALENDAR_DEFAULTS as $k => $v) $out[$k] = array_key_exists($k, $saved) ? (bool) $saved[$k] : $v;
    return $out;
}

function calendar_url(string $token): string { return base_url() . '/api/?r=calendar/feed&t=' . $token; }

function calendar_out(?array $row): array {
    return ['on' => (bool) $row, 'url' => $row ? calendar_url($row['token']) : null, 'options' => calendar_options($row),
        'created_at' => $row ? (int) $row['created_at'] : null, 'last_used_at' => $row && $row['last_used_at'] ? (int) $row['last_used_at'] : null,
        'uses' => $row ? (int) $row['uses'] : 0];
}

function calendar_new_token(): string { return bin2hex(random_bytes(20)); }

function route_calendar_link(int $uid, string $m) { return calendar_out(calendar_row($uid)); }

/** Turn the link on or off and choose what goes in. Off deletes the link, so the old one stops working. */
function route_calendar_link_save(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    $row = calendar_row($uid);
    $on = param('on');
    if ($on !== null && !$on) {
        q('DELETE FROM calendar_feeds WHERE user_id = ?', [$uid]);
        return calendar_out(null);
    }
    $opts = calendar_options($row);
    $in = param('options');
    if (is_array($in)) foreach ($in as $k => $v) if (array_key_exists($k, CALENDAR_DEFAULTS)) $opts[$k] = (bool) $v;
    if ($row) db_update('calendar_feeds', ['options' => json_encode($opts)], ['id' => $row['id']]);
    elseif ($on) db_insert('calendar_feeds', ['user_id' => $uid, 'token' => calendar_new_token(), 'options' => json_encode($opts), 'created_at' => time(), 'uses' => 0]);
    else fail(400, 'Turn the link on first');
    return calendar_out(calendar_row($uid));
}

/** A new secret: the old link stops working at once. */
function route_calendar_link_reset(int $uid, string $m) {
    if ($m !== 'POST') fail(405, 'Use POST');
    $row = calendar_row($uid);
    if (!$row) fail(400, 'Turn the link on first');
    db_update('calendar_feeds', ['token' => calendar_new_token(), 'created_at' => time(), 'last_used_at' => null, 'uses' => 0], ['id' => $row['id']]);
    return calendar_out(calendar_row($uid));
}

/** Block weeks in a range: [{date (Monday), end, week, weeks, phase, name}]. */
function calendar_block_weeks(int $uid, string $from, string $to): array {
    $out = [];
    foreach (blocks_for($uid) as $b) {
        for ($d = $b['start_date']; $d <= $b['end_date'] && $d <= $to; $d = date('Y-m-d', strtotime("$d 12:00 +7 days"))) {
            $end = date('Y-m-d', strtotime("$d 12:00 +6 days"));
            if ($end < $from) continue;
            $w = block_week($b, $d);
            if (!$w) continue;
            $out[] = ['date' => $d, 'end' => $end, 'week' => $w['week'], 'weeks' => $w['weeks'], 'phase' => $w['phase'], 'weight_pct' => $w['weight_pct'], 'name' => $b['name']];
        }
    }
    usort($out, fn($a, $b) => $a['date'] <=> $b['date']);
    return $out;
}

function calendar_phase_text(array $w): string {
    $p = ['build' => 'Build', 'peak' => 'Peak', 'deload' => 'Deload'][$w['phase']] ?? ucfirst($w['phase']);
    return $w['phase'] === 'deload' ? "Deload week ({$w['name']})" : "{$w['name']} week {$w['week']} of {$w['weeks']}: $p";
}

/* ---------- the feed ---------- */

/** GET api/?r=calendar/feed&t=<secret>. No sign-in: the secret is the key. */
function calendar_feed(): void {
    $t = (string) ($_GET['t'] ?? '');
    $row = preg_match('/^[a-f0-9]{40}$/', $t) ? q_one('SELECT * FROM calendar_feeds WHERE token = ?', [$t]) : null;
    if (!$row) { http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "This calendar link isn't active. Make a new one in Farrell Fitness: Settings, Calendar sync."; return; }
    q('UPDATE calendar_feeds SET last_used_at = ?, uses = uses + 1 WHERE id = ?', [time(), $row['id']]);
    $ics = calendar_ics((int) $row['user_id'], calendar_options($row));
    header('Content-Type: text/calendar; charset=utf-8');
    header('Content-Disposition: inline; filename="farrell-fitness.ics"');
    header('Cache-Control: no-cache');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') echo $ics;
}

function ics_text(string $s): string {
    return str_replace(["\\", "\r\n", "\n", ',', ';'], ["\\\\", '\n', '\n', '\,', '\;'], $s);
}

/** Folds a content line at 75 octets without splitting a UTF-8 character. */
function ics_line(string $line): string {
    $out = '';
    while (strlen($line) > 75) {
        $cut = 75;
        while ($cut > 0 && (ord($line[$cut]) & 0xC0) === 0x80) $cut--;
        $out .= substr($line, 0, $cut) . "\r\n ";
        $line = substr($line, $cut);
    }
    return $out . $line . "\r\n";
}

/** Minutes a planned session takes: "45 min" in its detail if there is one, else a default for its kind. */
function calendar_minutes(array $o): int {
    if (!empty($o['detail']) && preg_match('/(\d{1,3})\s*min/i', $o['detail'], $m)) return max(5, (int) $m[1]);
    return CALENDAR_MINUTES[$o['kind']] ?? 60;
}

/** Builds the .ics text. Times are the app's time zone (config), sent as UTC so every calendar app reads them the same. */
function calendar_ics(int $uid, array $opt, ?string $today = null): string {
    $today ??= today();
    $from = date('Y-m-d', strtotime("$today 12:00 -" . CALENDAR_PAST_DAYS . ' days'));
    $to = date('Y-m-d', strtotime("$today 12:00 +" . CALENDAR_AHEAD_DAYS . ' days'));
    $host = parse_url(base_url(), PHP_URL_HOST) ?: 'farrellfitness';
    $link = base_url() . '/#/train/calendar';
    $stamp = gmdate('Ymd\THis\Z');
    $kindOn = fn($k) => !empty($opt[$k]);
    $label = ['strength' => 'Strength', 'cardio' => 'Cardio', 'stretch' => 'Stretching'];
    $rows = schedule_rows($uid);
    $left = [];
    $occ = schedule_mark_done($uid, schedule_occurrences($rows, $from, $to), $from, $today, $left);
    $weeks = !empty($opt['blocks']) ? calendar_block_weeks($uid, $from, $to) : [];
    $weekOf = [];
    foreach ($weeks as $w) for ($i = 0; $i < 7; $i++) $weekOf[date('Y-m-d', strtotime("{$w['date']} 12:00 +$i days"))] = $w;

    $events = [];
    $add = function (string $uidKey, string $date, ?string $time, int $min, string $summary, string $desc, bool $allDay = false, ?string $endDate = null) use (&$events, $host, $stamp) {
        $e = ['BEGIN:VEVENT', "UID:$uidKey@$host", "DTSTAMP:$stamp"];
        $d = str_replace('-', '', $date);
        if ($allDay || !$time) {
            $e[] = "DTSTART;VALUE=DATE:$d";
            $e[] = 'DTEND;VALUE=DATE:' . str_replace('-', '', date('Y-m-d', strtotime(($endDate ?? $date) . ' 12:00 +1 day')));
            $e[] = 'TRANSP:TRANSPARENT';
        } else {
            $start = strtotime("$date $time");
            $e[] = 'DTSTART:' . gmdate('Ymd\THis\Z', $start);
            $e[] = 'DTEND:' . gmdate('Ymd\THis\Z', $start + $min * 60);
        }
        $e[] = 'SUMMARY:' . ics_text($summary);
        if ($desc !== '') $e[] = 'DESCRIPTION:' . ics_text($desc);
        $e[] = 'END:VEVENT';
        $events[] = $e;
    };

    foreach ($occ as $o) {
        if (!$kindOn($o['kind'])) continue;
        $title = $o['title'] . ($o['kind'] === 'strength' || !$o['detail'] ? '' : ", {$o['detail']}");
        $notes = [$label[$o['kind']]];
        if ($o['kind'] === 'strength' && $o['detail']) $notes[] = $o['detail'];
        if ($o['kind'] === 'strength' && isset($weekOf[$o['date']])) $notes[] = calendar_phase_text($weekOf[$o['date']]);
        if ($o['moved_from']) $notes[] = 'Moved from ' . date('D, M j', strtotime($o['moved_from'] . ' 12:00'));
        $key = "ff-s{$o['schedule_id']}-" . str_replace('-', '', $o['moved_from'] ?: $o['date']);
        if ($o['done']) {
            if (empty($opt['past'])) continue;
            $min = $o['logged']['min'] ?? null;
            $add($key, $o['date'], $o['time'], $min ?: calendar_minutes($o), "✓ $title", implode("\n", array_merge($notes, ['Done' . ($min ? ", $min min" : '')])));
        } elseif ($o['date'] >= $today) {
            $add($key, $o['date'], $o['time'], calendar_minutes($o), $title, implode("\n", array_merge($notes, ["Planned. Change it in Farrell Fitness: $link"])));
        }
        // A planned date that passed without a session is left out.
    }
    if (!empty($opt['past'])) {
        foreach ($left as $l) {
            if (!$kindOn($l['kind'])) continue;
            $min = $l['min'] ?: CALENDAR_MINUTES[$l['kind']];
            $add("ff-{$l['kind']}{$l['id']}", $l['date'], $l['time'], $min, "✓ {$l['title']}", "{$label[$l['kind']]}\nDone" . ($l['min'] ? ", {$l['min']} min" : ''));
        }
    }
    foreach ($weeks as $w) {
        $add('ff-b' . md5($w['name'] . $w['date']), $w['date'], null, 0, calendar_phase_text($w),
            $w['phase'] === 'deload' ? 'Lighter week: less weight and fewer sets.' : ($w['weight_pct'] ? sprintf('Weights %+.1f%% against week 1.', $w['weight_pct']) : 'Week 1 weights.'), true, $w['end']);
    }

    $out = ics_line('BEGIN:VCALENDAR') . ics_line('VERSION:2.0') . ics_line('PRODID:-//Farrell Fitness//Training calendar//EN')
        . ics_line('CALSCALE:GREGORIAN') . ics_line('METHOD:PUBLISH') . ics_line('X-WR-CALNAME:Farrell Fitness training')
        . ics_line('X-WR-CALDESC:' . ics_text('Your training schedule. Change it in the app; this calendar is read-only.'))
        . ics_line('REFRESH-INTERVAL;VALUE=DURATION:PT1H') . ics_line('X-PUBLISHED-TTL:PT1H');
    foreach ($events as $e) foreach ($e as $l) $out .= ics_line($l);
    return $out . ics_line('END:VCALENDAR');
}
