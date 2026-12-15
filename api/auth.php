<?php
// GET  api/auth.php                      -> { user|null, csrf, profile, preferences }
// POST api/auth.php {action:"register", username, password}
// POST api/auth.php {action:"login",    username, password}
// POST api/auth.php {action:"logout"}

require_once __DIR__ . '/lib.php';

$method = require_method('GET', 'POST');
start_session();

if ($method === 'GET') {
    $uid = current_user_id();
    respond(['csrf' => csrf_token()] + ($uid === null ? ['user' => null] : account_snapshot($uid)));
}

$in = read_json();
require_csrf($in);
$action = field_enum($in, 'action', ['register', 'login', 'logout']);

if ($action === 'logout') {
    $_SESSION = [];
    session_regenerate_id(true);
    $_SESSION['csrf'] = bin2hex(random_bytes(16));
    respond(['user' => null, 'csrf' => $_SESSION['csrf']]);
}

$username = field_string($in, 'username', 3, 24, '/^[A-Za-z0-9_]+$/');
$password = field_string($in, 'password', 8, 72);

if ($action === 'register') {
    $pdo = db();
    $pdo->beginTransaction();
    try {
        q('INSERT INTO users (username, created_at) VALUES (?, ?)', [$username, now()]);
    } catch (PDOException $e) {
        if (is_duplicate($e)) {
            fail(409, 'conflict', 'That username is taken.', 'username');
        }
        throw $e;
    }
    $uid = (int) $pdo->lastInsertId();
    q('INSERT INTO user_auth (user_id, password_hash) VALUES (?, ?)', [$uid, password_hash($password, PASSWORD_DEFAULT)]);
    q('INSERT INTO profiles (user_id, display_name, magic_balance, theme_name, updated_at) VALUES (?, ?, 3, ?, ?)', [$uid, $username, 'time', now()]);
    q('INSERT INTO preferences (user_id, updated_at) VALUES (?, ?)', [$uid, now()]);
    q('INSERT INTO magic_ledger (user_id, delta, reason, created_at) VALUES (?, 3, ?, ?)', [$uid, 'welcome', now()]);
    $pdo->commit();
    sign_in($uid);
    log_event('register', $uid);
    respond(['csrf' => csrf_token()] + account_snapshot($uid), 201);
}

// login
$row = q('SELECT u.id, a.password_hash, a.failed_attempts, a.locked_until
          FROM users u JOIN user_auth a ON a.user_id = u.id WHERE u.username = ?', [$username])->fetch();

if ($row && $row['locked_until'] !== null && $row['locked_until'] > now()) {
    fail(429, 'locked', 'Too many failed sign-ins. Try again in a few minutes.');
}
if (!$row || !password_verify($password, $row['password_hash'])) {
    if ($row) {
        $fails = (int) $row['failed_attempts'] + 1;
        $lock = $fails >= 5 ? gmdate('Y-m-d H:i:s', time() + 300) : null;
        q('UPDATE user_auth SET failed_attempts = ?, locked_until = ? WHERE user_id = ?', [$fails >= 5 ? 0 : $fails, $lock, (int) $row['id']]);
    }
    log_event('login_rejected', null);
    fail(401, 'auth_required', 'Username or password is wrong.');
}

$uid = (int) $row['id'];
if (password_needs_rehash($row['password_hash'], PASSWORD_DEFAULT)) {
    q('UPDATE user_auth SET password_hash = ? WHERE user_id = ?', [password_hash($password, PASSWORD_DEFAULT), $uid]);
}
q('UPDATE user_auth SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE user_id = ?', [now(), $uid]);
sign_in($uid);
respond(['csrf' => csrf_token()] + account_snapshot($uid));

// ----------------------------------------------------------------

function sign_in(int $uid): void
{
    session_regenerate_id(true);   // new id on privilege change
    $_SESSION['uid'] = $uid;
    $_SESSION['csrf'] = bin2hex(random_bytes(16));
}

function account_snapshot(int $uid): array
{
    $user = q('SELECT u.id, u.username, p.display_name, p.magic_balance, p.theme_name, p.theme_reason
               FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = ?', [$uid])->fetch();
    if (!$user) {
        $_SESSION = [];
        return ['user' => null];
    }
    $prefs = q('SELECT theme_mode, show_numbers, reduce_motion, default_mode, default_size FROM preferences WHERE user_id = ?', [$uid])->fetch();
    return [
        'user' => ['id' => (int) $user['id'], 'username' => $user['username']],
        'profile' => [
            'display_name'  => $user['display_name'],
            'magic_balance' => (int) $user['magic_balance'],
            'theme_name'    => $user['theme_name'],
            'theme_reason'  => $user['theme_reason'],
        ],
        'preferences' => [
            'theme_mode'    => $prefs['theme_mode'],
            'show_numbers'  => (bool) $prefs['show_numbers'],
            'reduce_motion' => (bool) $prefs['reduce_motion'],
            'default_mode'  => $prefs['default_mode'],
            'default_size'  => (int) $prefs['default_size'],
        ],
    ];
}
