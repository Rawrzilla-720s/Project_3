<?php
// API contract tests. Talks HTTP to a running copy of the API, like the browser does.
//
//   Local (SQLite copy, no MySQL needed):  sh tests/run_api_tests.sh
//   Against Codd (real MySQL):             API_BASE="https://codd.cs.gsu.edu/~USER/PATH/api/" php tests/api_test.php
//
// Each case prints PASS or FAIL with what was expected and what came back. Creates a fresh
// test user each run (name starts with t_) so it never touches real players' records.

$base = rtrim(getenv('API_BASE') ?: 'http://127.0.0.1:8765/api/', '/') . '/';
$cookies = [];
$csrf = '';
$passed = 0;
$failed = 0;

function http(string $method, string $path, $body = null, array $headers = [], bool $raw = false): array
{
    global $base, $cookies, $csrf;
    $h = ['Accept: application/json'];
    if ($cookies) {
        $h[] = 'Cookie: ' . implode('; ', array_map(function ($k, $v) { return "$k=$v"; }, array_keys($cookies), $cookies));
    }
    if ($method === 'POST') {
        $h[] = 'Content-Type: application/json';
        if (!array_key_exists('X-CSRF-Token', $headers)) {
            $h[] = 'X-CSRF-Token: ' . $csrf;
        }
    }
    foreach ($headers as $k => $v) {
        if ($v !== null) {
            $h[] = "$k: $v";
        }
    }
    $ctx = stream_context_create(['http' => [
        'method' => $method,
        'header' => implode("\r\n", $h),
        'content' => $body === null ? '' : ($raw ? $body : json_encode($body)),
        'ignore_errors' => true,
        'timeout' => 15,
    ]]);
    $text = @file_get_contents($base . $path, false, $ctx);
    $status = 0;
    foreach ($http_response_header ?? [] as $line) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $line, $m)) {
            $status = (int) $m[1];
        }
        if (stripos($line, 'Set-Cookie:') === 0 && preg_match('/^Set-Cookie:\s*([^=]+)=([^;]*)/i', $line, $m)) {
            $cookies[$m[1]] = $m[2];
        }
    }
    $json = json_decode((string) $text, true);
    if (is_array($json) && isset($json['data']['csrf'])) {
        $csrf = $json['data']['csrf'];
    }
    return [$status, $json];
}

function check(string $name, bool $ok, string $detail = ''): void
{
    global $passed, $failed;
    if ($ok) {
        $passed++;
        echo "PASS  $name\n";
    } else {
        $failed++;
        echo "FAIL  $name  $detail\n";
    }
}

function expect(string $name, array $res, int $status, ?string $code = null): void
{
    [$s, $j] = $res;
    $gotCode = $j['error']['code'] ?? null;
    check($name, $s === $status && ($code === null || $gotCode === $code),
        "expected $status" . ($code ? " $code" : '') . ", got $s " . json_encode($j));
}

// ---------------------------------------------------------------- auth and request shape

[$s, $j] = http('GET', 'auth.php');
check('GET auth returns a CSRF token and no user', $s === 200 && $j['data']['user'] === null && strlen($j['data']['csrf']) === 32);

expect('POST without CSRF token is refused', http('POST', 'auth.php', ['action' => 'logout'], ['X-CSRF-Token' => 'wrong']), 403, 'csrf');
expect('Malformed JSON is rejected, not coerced', http('POST', 'auth.php', '{"action": "login",', [], true), 400, 'bad_json');
expect('Username with spaces is rejected', http('POST', 'auth.php', ['action' => 'register', 'username' => 'bad name', 'password' => 'password1']), 422, 'validation');
expect('Short password is rejected', http('POST', 'auth.php', ['action' => 'register', 'username' => 't_short', 'password' => 'short']), 422, 'validation');
expect('Saving a run while signed out needs sign-in', http('POST', 'sessions.php', ['action' => 'abandon', 'session_id' => 1]), 401, 'auth_required');

$user = 't_' . substr(bin2hex(random_bytes(4)), 0, 8);
[$s, $j] = http('POST', 'auth.php', ['action' => 'register', 'username' => $user, 'password' => 'snowflake8']);
check('Register creates user, profile and 3 welcome snowflakes', $s === 201 && $j['data']['user']['username'] === $user && $j['data']['profile']['magic_balance'] === 3, json_encode($j));
expect('The same username cannot register twice', http('POST', 'auth.php', ['action' => 'register', 'username' => $user, 'password' => 'snowflake8']), 409, 'conflict');

// ---------------------------------------------------------------- session start validation

// 3x3 goal with the blank moved Up then Left: two moves from solved, solved again by "RD".
$near = '1,2,3,4,0,5,7,8,6';
$startBody = ['action' => 'start', 'mode' => 'snowfall', 'size' => 3, 'tiles' => $near, 'difficulty' => 'easy',
              'measure_method' => 'astar_optimal', 'solution_path' => 'RD'];

expect('Unsolvable board (two tiles swapped) is rejected', http('POST', 'sessions.php', ['tiles' => '1,2,3,4,5,6,8,7,0'] + $startBody), 422, 'validation');
expect('Board with a repeated tile is rejected', http('POST', 'sessions.php', ['tiles' => '1,1,3,4,0,5,7,8,6'] + $startBody), 422, 'validation');
expect('Wrong difficulty claim is rejected', http('POST', 'sessions.php', ['difficulty' => 'hard'] + $startBody), 422, 'validation');
expect('Claimed optimal path that does not solve is rejected', http('POST', 'sessions.php', ['solution_path' => 'DR'] + $startBody), 422, 'validation');
expect('Size outside the allowed set is rejected', http('POST', 'sessions.php', ['size' => 5] + $startBody), 422, 'validation');
expect('Size sent as text is rejected', http('POST', 'sessions.php', ['size' => '3'] + $startBody), 422, 'validation');

[$s, $j] = http('POST', 'sessions.php', $startBody);
check('Valid start creates an active run', $s === 201 && $j['data']['measure_method'] === 'astar_optimal' && $j['data']['difficulty_value'] === 2, json_encode($j));
$sid = $j['data']['session_id'] ?? 0;

// ---------------------------------------------------------------- completion

expect('Illegal move in the list is rejected', http('POST', 'sessions.php', ['action' => 'complete', 'session_id' => $sid, 'path' => 'RRRD', 'time_ms' => 900]), 422, 'validation');
expect('Moves that do not finish solved are rejected', http('POST', 'sessions.php', ['action' => 'complete', 'session_id' => $sid, 'path' => 'R', 'time_ms' => 900]), 422, 'validation');
expect('Time longer than the run has existed is rejected', http('POST', 'sessions.php', ['action' => 'complete', 'session_id' => $sid, 'path' => 'RD', 'time_ms' => 600000]), 422, 'validation');

[$s, $j] = http('GET', 'sessions.php?action=mine');
check('Rejected completions left the run active and unscored', $s === 200 && $j['data']['sessions'][0]['status'] === 'active' && $j['data']['sessions'][0]['moves'] === null, json_encode($j));

[$s, $j] = http('POST', 'sessions.php', ['action' => 'complete', 'session_id' => $sid, 'path' => 'RD', 'time_ms' => 1200]);
$gifts = array_column($j['data']['gifts_earned'] ?? [], 'code');
check('Valid completion is recorded once with efficiency 1', $s === 200 && $j['data']['moves'] === 2 && $j['data']['efficiency'] == 1, json_encode($j));
check('Completion earns 2 snowflakes (solve + efficient)', ($j['data']['magic_balance'] ?? 0) === 5, json_encode($j['data'] ?? $j));
check('Completion awards first_thaw, elf_perfect, quick_paws', !array_diff(['first_thaw', 'elf_perfect', 'quick_paws'], $gifts), json_encode($gifts));
check('Completion unlocks story chapter 1', ($j['data']['story_unlocked']['chapter'] ?? 0) === 1, json_encode($j['data']['story_unlocked'] ?? null));

expect('Submitting the same run again is refused', http('POST', 'sessions.php', ['action' => 'complete', 'session_id' => $sid, 'path' => 'RD', 'time_ms' => 1200]), 409, 'conflict');
[$s, $j] = http('GET', 'auth.php');
check('Duplicate submit did not add snowflakes', $j['data']['profile']['magic_balance'] === 5, json_encode($j['data']['profile']));

// Same board again: gifts already owned are not awarded twice.
[$s, $j] = http('POST', 'sessions.php', $startBody);
$sid2 = $j['data']['session_id'];
[$s, $j] = http('POST', 'sessions.php', ['action' => 'complete', 'session_id' => $sid2, 'path' => 'RD', 'time_ms' => 1100]);
check('Repeat completion earns no duplicate gift', $s === 200 && $j['data']['gifts_earned'] === [], json_encode($j));
[$s, $j] = http('GET', 'gifts.php');
$earned = array_filter($j['data']['gifts'], function ($g) { return $g['earned']; });
check('Gift inventory reads back exactly 3 gifts', count($earned) === 3, json_encode($earned));

// ---------------------------------------------------------------- magic

expect('Magic on a finished run is refused', http('POST', 'sessions.php', ['action' => 'magic', 'session_id' => $sid2, 'kind' => 'hint']), 409, 'conflict');
[$s, $j] = http('POST', 'sessions.php', $startBody);
$sid3 = $j['data']['session_id'];
$balances = [];
for ($i = 0; $i < 3; $i++) {
    [$s, $j] = http('POST', 'sessions.php', ['action' => 'magic', 'session_id' => $sid3, 'kind' => $i ? 'hint' : 'preview']);
    $balances[] = $j['data']['magic_balance'] ?? null;
}
[$s0, $j0] = http('GET', 'auth.php');
$before = $j0['data']['profile']['magic_balance'];
check('Three magic uses on easy spend one snowflake each', $balances === [$before + 2, $before + 1, $before], json_encode([$balances, $before]));
expect('A fourth use on easy is refused', http('POST', 'sessions.php', ['action' => 'magic', 'session_id' => $sid3, 'kind' => 'hint']), 409, 'conflict');
[$s, $j] = http('GET', 'auth.php');
check('Refused use left the balance unchanged (transaction rolled back)', $j['data']['profile']['magic_balance'] === $before, json_encode($j['data']['profile']));
expect('Unknown magic kind is rejected', http('POST', 'sessions.php', ['action' => 'magic', 'session_id' => $sid3, 'kind' => 'teleport']), 422, 'validation');

// ---------------------------------------------------------------- abandon

[$s, $j] = http('POST', 'sessions.php', ['action' => 'abandon', 'session_id' => $sid3]);
check('Abandon ends an active run', $s === 200 && $j['data']['status'] === 'abandoned', json_encode($j));
expect('A run cannot be abandoned twice', http('POST', 'sessions.php', ['action' => 'abandon', 'session_id' => $sid3]), 409, 'conflict');
expect('An abandoned run cannot be completed', http('POST', 'sessions.php', ['action' => 'complete', 'session_id' => $sid3, 'path' => 'RD', 'time_ms' => 900]), 409, 'conflict');
expect('Another player\'s or missing run is not found', http('POST', 'sessions.php', ['action' => 'abandon', 'session_id' => 999999]), 404, 'not_found');

// ---------------------------------------------------------------- story

[$s, $j] = http('GET', 'story.php');
check('Story reads back level 1 and only chapter 1 text', $j['data']['level'] === 1 && $j['data']['chapters'][0]['body'] !== null && $j['data']['chapters'][1]['body'] === null, json_encode($j['data']['level'] ?? $j));
expect('Skipping to chapter 3 is refused', http('POST', 'story.php', ['chapter' => 3, 'session_id' => $sid2]), 409, 'conflict');
expect('A 3x3 run cannot unlock chapter 2 (needs 4x4)', http('POST', 'story.php', ['chapter' => 2, 'session_id' => $sid2]), 409, 'conflict');
[$s, $j] = http('GET', 'story.php');
check('Refused unlocks left progress at level 1', $j['data']['level'] === 1);

// ---------------------------------------------------------------- solver runs

$anchor = '5,3,8,7,4,2,1,0,6';
$run = ['size' => 3, 'tiles' => $anchor, 'algorithm' => 'astar', 'budget' => 50, 'status' => 'cutoff',
        'expanded' => 50, 'max_frontier' => 40, 'time_ms' => 0.4];
expect('A cutoff that carries a solution is rejected', http('POST', 'solver_runs.php', ['solution_path' => 'UD'] + $run), 422, 'validation');
expect('Expanded above budget is rejected', http('POST', 'solver_runs.php', ['expanded' => 51] + $run), 422, 'validation');
[$s, $j] = http('POST', 'solver_runs.php', ['solution_path' => null] + $run);
check('A cutoff is stored with no solution length', $s === 201 && $j['data']['status'] === 'cutoff' && $j['data']['solution_length'] === null, json_encode($j));
expect('A "solved" run whose path does not solve is rejected', http('POST', 'solver_runs.php', ['status' => 'solved', 'budget' => 1000, 'expanded' => 147, 'solution_path' => 'UUUU'] + $run), 422, 'validation');
expect('DFS without a depth limit is rejected', http('POST', 'solver_runs.php', ['algorithm' => 'dfs'] + $run), 422, 'validation');
[$s, $j] = http('GET', 'sessions.php?action=mine');
$completed = array_filter($j['data']['sessions'], function ($x) { return $x['status'] === 'completed'; });
check('Solver runs created no game session or win', count($completed) === 2 && count($j['data']['sessions']) === 3, json_encode(array_column($j['data']['sessions'], 'status')));

// ---------------------------------------------------------------- reads, ranking, failure

[$s, $j] = http('GET', 'leaderboard.php?size=3&difficulty=easy&assisted=0');
$names = array_column($j['data']['rows'] ?? [], 'username');
check('Leaderboard lists the unassisted 3x3 easy runs, fewest moves first', $s === 200 && in_array($user, $names, true) && $j['data']['rows'][0]['moves'] <= end($j['data']['rows'])['moves'], json_encode($j));
expect('Leaderboard rejects an unknown difficulty', http('GET', 'leaderboard.php?size=3&difficulty=impossible'), 422, 'validation');
expect('Leaderboard rejects size 5', http('GET', 'leaderboard.php?size=5&difficulty=easy'), 422, 'validation');

[$s, $j] = http('GET', 'analytics.php');
check('Analytics returns algorithm, player and system sections', $s === 200 && isset($j['data']['algorithms'], $j['data']['player'], $j['data']['system']), json_encode(array_keys($j['data'] ?? [])));

expect('Simulated database failure returns 503 JSON', http('GET', 'leaderboard.php?size=3&difficulty=easy', null, ['X-Simulate' => 'db-down']), 503, 'db_unavailable');
expect('Wrong HTTP method is refused', http('GET', 'preferences.php'), 405, 'method');

[$s, $j] = http('POST', 'preferences.php', ['theme_mode' => 'night', 'show_numbers' => false, 'reduce_motion' => true, 'default_mode' => 'aurora', 'default_size' => 6]);
[$s2, $j2] = http('GET', 'auth.php');
check('Preferences save and read back', $s === 200 && $j2['data']['preferences']['theme_mode'] === 'night' && $j2['data']['preferences']['default_size'] === 6, json_encode($j2['data']['preferences'] ?? $j2));
expect('Preference with a bad value is rejected', http('POST', 'preferences.php', ['theme_mode' => 'purple', 'show_numbers' => false, 'reduce_motion' => true, 'default_mode' => 'aurora', 'default_size' => 6]), 422, 'validation');

// ---------------------------------------------------------------- sign in / out

http('POST', 'auth.php', ['action' => 'logout']);
expect('Wrong password is refused', http('POST', 'auth.php', ['action' => 'login', 'username' => $user, 'password' => 'not-the-one']), 401, 'auth_required');
[$s, $j] = http('POST', 'auth.php', ['action' => 'login', 'username' => $user, 'password' => 'snowflake8']);
check('Correct password signs in', $s === 200 && $j['data']['user']['username'] === $user, json_encode($j));

echo "\n$passed passed, $failed failed\n";
exit($failed ? 1 : 0);
