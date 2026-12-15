<?php
// Shared helpers for every endpoint: JSON responses, input validation, the PDO connection,
// PHP sessions, CSRF and analytics logging.
//
// Response contract (all endpoints):
//   success  { "ok": true,  "data": { ... } }                                   HTTP 200 / 201
//   failure  { "ok": false, "error": { "code": "...", "message": "...", "field": "..."? } }
//   codes    bad_json 400 · validation 422 · auth_required 401 · csrf 403 · forbidden 403
//            not_found 404 · method 405 · conflict 409 · locked 429 · db_unavailable 503 · server 500

declare(strict_types=1);

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/puzzle_rules.php';

date_default_timezone_set('UTC');
ini_set('display_errors', '0');   // never leak warnings (or credentials) into a JSON body

define('REQUEST_STARTED', microtime(true));

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

set_exception_handler(function (Throwable $e) {
    error_log('[elf-api] ' . get_class($e) . ': ' . $e->getMessage());
    // A failed connection is answered in db() with 503. Reaching here means a query failed
    // on a working connection: a server bug, not an outage, so it must not claim one.
    if ($e instanceof PDOException) {
        fail(500, 'server', 'A database query failed. Nothing was saved.');
    }
    fail(500, 'server', 'Unexpected server error. Nothing was saved.');
});

// ---------------------------------------------------------------- responses

function respond($data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode(['ok' => true, 'data' => $data], JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $code, string $message, ?string $field = null): void
{
    if (db_is_open()) {
        $pdo = db();
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
    }
    http_response_code($status);
    $error = ['code' => $code, 'message' => $message];
    if ($field !== null) {
        $error['field'] = $field;
    }
    echo json_encode(['ok' => false, 'error' => $error], JSON_UNESCAPED_SLASHES);
    exit;
}

function require_method(string ...$allowed): string
{
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!in_array($method, $allowed, true)) {
        header('Allow: ' . implode(', ', $allowed));
        fail(405, 'method', 'Use ' . implode(' or ', $allowed) . ' for this endpoint.');
    }
    return $method;
}

// ---------------------------------------------------------------- input

/** Reads a JSON object body. Malformed JSON is rejected, never coerced. */
function read_json(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || strlen($raw) > 300000) {
        fail(400, 'bad_json', 'Request body is missing or too large.');
    }
    // sendBeacon posts text/plain; it carries the same JSON.
    $data = json_decode($raw, true);
    if (!is_array($data) || json_last_error() !== JSON_ERROR_NONE) {
        fail(400, 'bad_json', 'Request body must be a JSON object.');
    }
    return $data;
}

function field_string(array $in, string $key, int $min, int $max, ?string $pattern = null): string
{
    if (!isset($in[$key]) || !is_string($in[$key])) {
        fail(422, 'validation', "$key is required and must be text.", $key);
    }
    $v = $in[$key];
    $len = strlen($v);
    if ($len < $min || $len > $max) {
        fail(422, 'validation', "$key must be $min to $max characters.", $key);
    }
    if ($pattern !== null && !preg_match($pattern, $v)) {
        fail(422, 'validation', "$key has characters that are not allowed.", $key);
    }
    return $v;
}

/** Integers only: 12 passes, "12", 12.5 and true are rejected. */
function field_int(array $in, string $key, int $min, int $max): int
{
    if (!isset($in[$key]) || !is_int($in[$key])) {
        fail(422, 'validation', "$key is required and must be a whole number.", $key);
    }
    $v = $in[$key];
    if ($v < $min || $v > $max) {
        fail(422, 'validation', "$key must be between $min and $max.", $key);
    }
    return $v;
}

function field_number(array $in, string $key, float $min, float $max): float
{
    if (!isset($in[$key]) || !(is_int($in[$key]) || is_float($in[$key]))) {
        fail(422, 'validation', "$key is required and must be a number.", $key);
    }
    $v = (float) $in[$key];
    if ($v < $min || $v > $max) {
        fail(422, 'validation', "$key must be between $min and $max.", $key);
    }
    return $v;
}

function field_enum(array $in, string $key, array $allowed): string
{
    if (!isset($in[$key]) || !is_string($in[$key]) || !in_array($in[$key], $allowed, true)) {
        fail(422, 'validation', "$key must be one of: " . implode(', ', $allowed) . '.', $key);
    }
    return $in[$key];
}

function query_int(string $key, int $default, int $min, int $max): int
{
    if (!isset($_GET[$key])) {
        return $default;
    }
    if (!preg_match('/^\d{1,6}$/', (string) $_GET[$key])) {
        fail(422, 'validation', "$key must be a whole number.", $key);
    }
    $v = (int) $_GET[$key];
    if ($v < $min || $v > $max) {
        fail(422, 'validation', "$key must be between $min and $max.", $key);
    }
    return $v;
}

// ---------------------------------------------------------------- database

$GLOBALS['__pdo'] = null;

function db_is_open(): bool
{
    return $GLOBALS['__pdo'] instanceof PDO;
}

function db(): PDO
{
    if (db_is_open()) {
        return $GLOBALS['__pdo'];
    }
    $cfg = app_config();

    // App-scoped failure for the F1 demo: this request refuses to open its own connection.
    $simulate = $_SERVER['HTTP_X_SIMULATE'] ?? '';
    if ($cfg['allow_simulation'] && $simulate === 'db-down') {
        fail(503, 'db_unavailable', 'The database is unavailable (simulated). Nothing was saved.');
    }

    $options = [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
        PDO::ATTR_TIMEOUT            => 5,
    ];
    try {
        if ($cfg['driver'] === 'sqlite') {
            $pdo = new PDO('sqlite:' . $cfg['sqlite_path'], null, null, $options);
            $pdo->exec('PRAGMA foreign_keys = ON');
        } else {
            $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $cfg['host'], $cfg['port'], $cfg['name']);
            $pdo = new PDO($dsn, $cfg['user'], $cfg['pass'], $options);
        }
    } catch (PDOException $e) {
        error_log('[elf-api] connect failed: ' . $e->getMessage());
        fail(503, 'db_unavailable', 'The database is unavailable. Nothing was saved.');
    }
    $GLOBALS['__pdo'] = $pdo;
    return $pdo;
}

/** Prepared statement helper. Integers are bound as integers (needed for LIMIT). */
function q(string $sql, array $params = []): PDOStatement
{
    $stmt = db()->prepare($sql);
    foreach ($params as $k => $v) {
        $name = is_int($k) ? $k + 1 : $k;
        if (is_int($v)) {
            $stmt->bindValue($name, $v, PDO::PARAM_INT);
        } elseif ($v === null) {
            $stmt->bindValue($name, null, PDO::PARAM_NULL);
        } else {
            $stmt->bindValue($name, (string) $v, PDO::PARAM_STR);
        }
    }
    $stmt->execute();
    return $stmt;
}

function is_duplicate(PDOException $e): bool
{
    return $e->getCode() === '23000';
}

function now(): string
{
    return gmdate('Y-m-d H:i:s');
}

/** Analytics never breaks the request it is measuring. */
function log_event(string $type, ?int $userId, ?string $detail = null, ?float $durationMs = null): void
{
    try {
        if ($durationMs === null) {
            $durationMs = round((microtime(true) - REQUEST_STARTED) * 1000, 2);
        }
        q('INSERT INTO analytics_events (user_id, event_type, detail, duration_ms, created_at) VALUES (?, ?, ?, ?, ?)',
            [$userId, $type, $detail === null ? null : substr($detail, 0, 255), (string) $durationMs, now()]);
    } catch (Throwable $e) {
        error_log('[elf-api] analytics skipped: ' . $e->getMessage());
    }
}

// ---------------------------------------------------------------- sessions, auth, CSRF

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    session_name('elfws');
    session_set_cookie_params([
        'lifetime' => 0,
        'path'     => '/',
        'secure'   => $secure,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(16));
    }
}

function csrf_token(): string
{
    start_session();
    return $_SESSION['csrf'];
}

/** Every POST must echo the session's token (header, or body field for sendBeacon). */
function require_csrf(?array $body = null): void
{
    start_session();
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? ($body['csrf'] ?? '');
    if (!is_string($sent) || !hash_equals($_SESSION['csrf'], $sent)) {
        fail(403, 'csrf', 'Session expired or request not from this app. Reload and try again.');
    }
}

function current_user_id(): ?int
{
    start_session();
    return isset($_SESSION['uid']) ? (int) $_SESSION['uid'] : null;
}

function require_user(): int
{
    $uid = current_user_id();
    if ($uid === null) {
        fail(401, 'auth_required', 'Sign in to save to the server. This result stays in this visit only.');
    }
    return $uid;
}

// ---------------------------------------------------------------- shared records

/** Finds or inserts the puzzle row for a board. Returns its id. */
function upsert_puzzle(int $size, array $tiles, string $method, int $value, ?string $path, ?int $seed, ?int $userId): int
{
    $csv = implode(',', $tiles);
    $hash = sha1($csv);
    $row = q('SELECT id, measure_method FROM puzzles WHERE size = ? AND tiles_hash = ?', [$size, $hash])->fetch();
    $label = difficulty_label($size, $method, $value);
    if ($row) {
        // An exact optimum replaces an estimate, never the other way round.
        if ($row['measure_method'] !== 'astar_optimal' && $method === 'astar_optimal') {
            q('UPDATE puzzles SET measure_method = ?, difficulty_value = ?, difficulty = ?, solution_path = ? WHERE id = ?',
                [$method, $value, $label, $path, (int) $row['id']]);
        }
        return (int) $row['id'];
    }
    try {
        q('INSERT INTO puzzles (size, tiles, tiles_hash, difficulty, difficulty_value, measure_method, solution_path, generator_seed, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$size, $csv, $hash, $label, $value, $method, $path, $seed, $userId, now()]);
        return (int) db()->lastInsertId();
    } catch (PDOException $e) {
        if (is_duplicate($e)) {   // another request inserted the same board first
            return (int) q('SELECT id FROM puzzles WHERE size = ? AND tiles_hash = ?', [$size, $hash])->fetchColumn();
        }
        throw $e;
    }
}

/**
 * Checks a client's difficulty claim against the server's own measurement.
 * Returns [method, value, label, optimalPathOrNull] or fails with 422.
 */
function verify_difficulty(array $tiles, int $size, array $in): array
{
    $method = field_enum($in, 'measure_method', ['astar_optimal', 'heuristic_bound']);
    $h = heuristic($tiles, $size);
    $path = null;
    if ($method === 'astar_optimal') {
        if ($size > 4) {
            fail(422, 'validation', 'Exact optimal lengths are only measured on 3x3 and 4x4.', 'measure_method');
        }
        $path = field_string($in, 'solution_path', 0, 120, '/^[UDLR]*$/');
        $end = apply_path($tiles, $size, $path);
        if ($end === null || !is_goal($end)) {
            fail(422, 'validation', 'solution_path does not solve this board.', 'solution_path');
        }
        $value = strlen($path);
        if ($value < $h) {
            fail(422, 'validation', 'Claimed optimal length is below the admissible lower bound.', 'solution_path');
        }
    } else {
        $value = $h;   // the server's own number, not the client's
    }
    $label = difficulty_label($size, $method, $value);
    if (isset($in['difficulty']) && $in['difficulty'] !== $label) {
        fail(422, 'validation', "Measured difficulty is $label, not {$in['difficulty']}.", 'difficulty');
    }
    return [$method, $value, $label, $path];
}
