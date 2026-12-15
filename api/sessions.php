<?php
// Game-session lifecycle. The server owns it: one active run per player, and a run ends once.
//
// POST {action:"start", mode, size, tiles, difficulty, measure_method, solution_path?, seed?}
//      -> 201 {session_id, puzzle_id, difficulty, difficulty_value, measure_method, magic_cap}
// POST {action:"complete", session_id, path, time_ms}
//      -> {moves, time_ms, efficiency, magic_balance, gifts_earned[], story_unlocked, theme}
// POST {action:"abandon", session_id}                (also accepted from navigator.sendBeacon)
// POST {action:"magic", session_id, kind:"hint"|"preview"} -> {magic_balance, magic_left}
// GET  ?action=mine -> {sessions[], summary}

require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/story_rules.php';

$method = require_method('GET', 'POST');

if ($method === 'GET') {
    $uid = require_user();
    $sessions = q('SELECT s.id, s.mode, s.size, s.difficulty, s.status, s.moves, s.time_ms, s.optimal_length,
                          s.efficiency, s.magic_used, s.assisted, s.started_at, s.ended_at
                   FROM game_sessions s WHERE s.user_id = ? ORDER BY s.id DESC LIMIT ?', [$uid, 25])->fetchAll();
    respond(['sessions' => array_map('session_out', $sessions)]);
}

$in = read_json();
require_csrf($in);
$uid = require_user();
$action = field_enum($in, 'action', ['start', 'complete', 'abandon', 'magic']);

// ---------------------------------------------------------------- start
if ($action === 'start') {
    $mode = field_enum($in, 'mode', PUZZLE_MODES);
    $size = field_int($in, 'size', 3, 10);
    $tiles = parse_tiles($in['tiles'] ?? null, $size);
    if ($tiles === null) {
        fail(422, 'validation', 'tiles must list every number from 0 to ' . ($size * $size - 1) . ' once.', 'tiles');
    }
    if (!is_solvable($tiles, $size)) {
        fail(422, 'validation', 'This board cannot be solved (parity check failed).', 'tiles');
    }
    if (is_goal($tiles)) {
        fail(422, 'validation', 'The board is already solved; shuffle first.', 'tiles');
    }
    field_enum($in, 'difficulty', PUZZLE_DIFFICULTIES);
    [$measure, $value, $label, $optimalPath] = verify_difficulty($tiles, $size, $in);
    $seed = isset($in['seed']) && is_int($in['seed']) && $in['seed'] >= 0 && $in['seed'] <= 4294967295 ? $in['seed'] : null;

    $pdo = db();
    $pdo->beginTransaction();
    $puzzleId = upsert_puzzle($size, $tiles, $measure, $value, $optimalPath, $seed, $uid);
    q('UPDATE puzzles SET times_played = times_played + 1 WHERE id = ?', [$puzzleId]);
    // One active run per player: an older unfinished run becomes abandoned, with no result.
    q("UPDATE game_sessions SET status = 'abandoned', ended_at = ? WHERE user_id = ? AND status = 'active'", [now(), $uid]);
    q("INSERT INTO game_sessions (user_id, puzzle_id, mode, size, difficulty, status, optimal_length, started_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)",
        [$uid, $puzzleId, $mode, $size, $label, $measure === 'astar_optimal' ? $value : null, now()]);
    $sessionId = (int) $pdo->lastInsertId();
    $pdo->commit();

    log_event('session_start', $uid, "size=$size difficulty=$label");
    respond([
        'session_id'       => $sessionId,
        'puzzle_id'        => $puzzleId,
        'difficulty'       => $label,
        'difficulty_value' => $value,
        'measure_method'   => $measure,
        'magic_cap'        => magic_cap($label),
    ], 201);
}

// Every other action names an existing run of this player.
$sessionId = field_int($in, 'session_id', 1, PHP_INT_MAX);
$session = q('SELECT s.*, p.tiles AS start_tiles FROM game_sessions s JOIN puzzles p ON p.id = s.puzzle_id
              WHERE s.id = ? AND s.user_id = ?', [$sessionId, $uid])->fetch();
if (!$session) {
    fail(404, 'not_found', 'No such run for this player.', 'session_id');
}

// ---------------------------------------------------------------- abandon
if ($action === 'abandon') {
    $n = q("UPDATE game_sessions SET status = 'abandoned', ended_at = ? WHERE id = ? AND status = 'active'", [now(), $sessionId])->rowCount();
    if ($n !== 1) {
        fail(409, 'conflict', "This run is already {$session['status']}.");
    }
    log_event('session_abandon', $uid);
    respond(['session_id' => $sessionId, 'status' => 'abandoned']);
}

// ---------------------------------------------------------------- magic (hint / preview)
if ($action === 'magic') {
    $kind = field_enum($in, 'kind', ['hint', 'preview']);
    if ($session['status'] !== 'active') {
        fail(409, 'conflict', 'Magic can only be used during an active run.');
    }
    $cap = magic_cap($session['difficulty']);
    $pdo = db();
    $pdo->beginTransaction();
    // Both conditional updates must succeed, or neither is kept.
    $spent = q('UPDATE profiles SET magic_balance = magic_balance - 1, updated_at = ? WHERE user_id = ? AND magic_balance >= 1', [now(), $uid])->rowCount();
    if ($spent !== 1) {
        fail(409, 'conflict', 'No magic snowflakes left. Solve a puzzle to earn more.', 'kind');
    }
    $used = q("UPDATE game_sessions SET magic_used = magic_used + 1, assisted = 1
               WHERE id = ? AND status = 'active' AND magic_used < ?", [$sessionId, $cap])->rowCount();
    if ($used !== 1) {
        fail(409, 'conflict', "This difficulty allows $cap magic use" . ($cap === 1 ? '' : 's') . ' per run.', 'kind');
    }
    q('INSERT INTO magic_ledger (user_id, session_id, delta, reason, created_at) VALUES (?, ?, -1, ?, ?)', [$uid, $sessionId, $kind, now()]);
    $pdo->commit();

    $balance = (int) q('SELECT magic_balance FROM profiles WHERE user_id = ?', [$uid])->fetchColumn();
    $usedNow = (int) q('SELECT magic_used FROM game_sessions WHERE id = ?', [$sessionId])->fetchColumn();
    respond(['magic_balance' => $balance, 'magic_left' => $cap - $usedNow, 'kind' => $kind]);
}

// ---------------------------------------------------------------- complete
$path = field_string($in, 'path', 1, 60000, '/^[UDLR]+$/');
$timeMs = field_int($in, 'time_ms', 0, 86400000);

if ($session['status'] !== 'active') {
    fail(409, 'conflict', "This run is already {$session['status']}; a run is recorded once.");
}

// Replay every move from the stored starting board. The client's word is not enough.
$size = (int) $session['size'];
$start = array_map('intval', explode(',', $session['start_tiles']));
$end = apply_path($start, $size, $path);
if ($end === null) {
    fail(422, 'validation', 'The move list contains an illegal move.', 'path');
}
if (!is_goal($end)) {
    fail(422, 'validation', 'The move list does not finish on the solved board.', 'path');
}
$moves = strlen($path);
$serverElapsedMs = (time() - strtotime($session['started_at'] . ' UTC')) * 1000;
if ($timeMs > $serverElapsedMs + 3000) {
    fail(422, 'validation', 'time_ms is longer than the run has existed on the server.', 'time_ms');
}
if ($timeMs < $moves * 20) {
    fail(422, 'validation', 'time_ms is too short for that many moves.', 'time_ms');
}

$optimal = $session['optimal_length'] === null ? null : (int) $session['optimal_length'];
$efficiency = $optimal === null ? null : round(min(1, $optimal / $moves), 4);

$pdo = db();
$pdo->beginTransaction();
$n = q("UPDATE game_sessions SET status = 'completed', moves = ?, time_ms = ?, path = ?, efficiency = ?, ended_at = ?
        WHERE id = ? AND status = 'active'",
    [$moves, $timeMs, $path, $efficiency === null ? null : (string) $efficiency, now(), $sessionId])->rowCount();
if ($n !== 1) {
    fail(409, 'conflict', 'This run was already recorded.');   // a duplicate submit lost the race
}

// Magic earned by real completions only.
$earned = 1;
q("INSERT INTO magic_ledger (user_id, session_id, delta, reason, created_at) VALUES (?, ?, 1, 'solve', ?)", [$uid, $sessionId, now()]);
if ($efficiency !== null && $efficiency >= 0.9) {
    $earned++;
    q("INSERT INTO magic_ledger (user_id, session_id, delta, reason, created_at) VALUES (?, ?, 1, 'efficient_solve', ?)", [$uid, $sessionId, now()]);
}
q('UPDATE profiles SET magic_balance = magic_balance + ?, updated_at = ? WHERE user_id = ?', [$earned, now(), $uid]);

$gifts = award_gifts($uid, $sessionId, $session, $moves, $timeMs, $optimal);
$story = try_unlock_next_chapter($uid, $sessionId);
$theme = update_performance_theme($uid);
$pdo->commit();

log_event('session_complete', $uid, "size=$size moves=$moves");
$balance = (int) q('SELECT magic_balance FROM profiles WHERE user_id = ?', [$uid])->fetchColumn();
respond([
    'session_id'     => $sessionId,
    'moves'          => $moves,
    'time_ms'        => $timeMs,
    'optimal_length' => $optimal,
    'efficiency'     => $efficiency,
    'magic_earned'   => $earned,
    'magic_balance'  => $balance,
    'gifts_earned'   => $gifts,
    'story_unlocked' => $story,
    'theme'          => $theme,
]);

// ----------------------------------------------------------------

function session_out(array $s): array
{
    foreach (['id', 'size', 'moves', 'time_ms', 'optimal_length', 'magic_used', 'assisted'] as $k) {
        $s[$k] = $s[$k] === null ? null : (int) $s[$k];
    }
    $s['efficiency'] = $s['efficiency'] === null ? null : (float) $s['efficiency'];
    return $s;
}

/** Inserts each newly met gift. The (user_id, gift_code) key turns a repeat into a no-op. */
function award_gifts(int $uid, int $sessionId, array $session, int $moves, int $timeMs, ?int $optimal): array
{
    $size = (int) $session['size'];
    $candidates = ['first_thaw'];
    if ($optimal !== null && $moves === $optimal) {
        $candidates[] = 'elf_perfect';
    }
    if ($size >= 6) {
        $candidates[] = 'big_sleigh';
    }
    if ($session['difficulty'] === 'hard' && (int) $session['magic_used'] === 0) {
        $candidates[] = 'clear_head';
    }
    if ($size === 3 && $timeMs < 20000) {
        $candidates[] = 'quick_paws';
    }
    $modes = (int) q("SELECT COUNT(DISTINCT mode) FROM game_sessions WHERE user_id = ? AND status = 'completed'", [$uid])->fetchColumn();
    if ($modes >= 3) {
        $candidates[] = 'three_scenes';
    }

    $owned = array_column(q('SELECT gift_code FROM user_gifts WHERE user_id = ?', [$uid])->fetchAll(), 'gift_code');
    $new = [];
    foreach (array_diff($candidates, $owned) as $code) {
        try {
            q('INSERT INTO user_gifts (user_id, gift_code, session_id, earned_at) VALUES (?, ?, ?, ?)', [$uid, $code, $sessionId, now()]);
            $new[] = $code;
        } catch (PDOException $e) {
            if (!is_duplicate($e)) {
                throw $e;
            }
        }
    }
    if (!$new) {
        return [];
    }
    $in = implode(',', array_fill(0, count($new), '?'));
    return q("SELECT code, name, description FROM gifts WHERE code IN ($in)", $new)->fetchAll();
}

function update_performance_theme(int $uid): array
{
    $rows = q("SELECT efficiency FROM game_sessions WHERE user_id = ? AND status = 'completed' AND efficiency IS NOT NULL
               ORDER BY ended_at DESC, id DESC LIMIT ?", [$uid, 3])->fetchAll();
    [$name, $reason] = performance_theme(array_map(function ($r) { return (float) $r['efficiency']; }, $rows));
    q('UPDATE profiles SET theme_name = ?, theme_reason = ?, updated_at = ? WHERE user_id = ?', [$name, $reason, now(), $uid]);
    return ['theme_name' => $name, 'theme_reason' => $reason];
}
