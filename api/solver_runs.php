<?php
// POST api/solver_runs.php
//   {size, tiles, algorithm, budget, depth_limit?, status, expanded, max_frontier, time_ms, solution_path?}
//   -> 201 {run_id, puzzle_id, solution_length}
// GET  api/solver_runs.php?size=3&tiles=1,2,... -> {runs:[...]} for that board
//
// A "solved" run must carry a path the server replays to the goal. A "cutoff" must carry no
// path: a search that hit its budget is never stored as a solution, and solver runs never
// create, complete or score a game session.

require_once __DIR__ . '/lib.php';

$method = require_method('GET', 'POST');

if ($method === 'GET') {
    $size = query_int('size', 3, 3, 10);
    $tiles = parse_tiles($_GET['tiles'] ?? null, $size);
    if ($tiles === null) {
        fail(422, 'validation', 'tiles is not a valid board for that size.', 'tiles');
    }
    $rows = q('SELECT r.id, r.algorithm, r.budget, r.depth_limit, r.status, r.expanded, r.max_frontier, r.time_ms,
                      r.solution_length, r.created_at
               FROM solver_runs r JOIN puzzles p ON p.id = r.puzzle_id
               WHERE p.size = ? AND p.tiles_hash = ? ORDER BY r.id DESC LIMIT ?',
        [$size, sha1(implode(',', $tiles)), 30])->fetchAll();
    respond(['runs' => array_map('run_out', $rows)]);
}

$in = read_json();
require_csrf($in);
$uid = require_user();

$size = field_int($in, 'size', 3, 10);
$tiles = parse_tiles($in['tiles'] ?? null, $size);
if ($tiles === null) {
    fail(422, 'validation', 'tiles must list every number from 0 to ' . ($size * $size - 1) . ' once.', 'tiles');
}
if (!is_solvable($tiles, $size)) {
    fail(422, 'validation', 'This board cannot be solved (parity check failed).', 'tiles');
}
$algorithm = field_enum($in, 'algorithm', ['bfs', 'dfs', 'astar']);
$budget = field_int($in, 'budget', 1, 5000000);
$depthLimit = null;
if ($algorithm === 'dfs') {
    $depthLimit = field_int($in, 'depth_limit', 1, 500);
}
$status = field_enum($in, 'status', ['solved', 'cutoff']);
$expanded = field_int($in, 'expanded', 0, 5000000);
$frontier = field_int($in, 'max_frontier', 0, 20000000);
$timeMs = field_number($in, 'time_ms', 0, 600000);

if ($expanded > $budget) {
    fail(422, 'validation', 'expanded cannot exceed the budget.', 'expanded');
}

$path = null;
$length = null;
if ($status === 'solved') {
    $path = field_string($in, 'solution_path', 0, 20000, '/^[UDLR]*$/');
    $end = apply_path($tiles, $size, $path);
    if ($end === null || !is_goal($end)) {
        fail(422, 'validation', 'solution_path does not solve this board.', 'solution_path');
    }
    $length = strlen($path);
    if ($algorithm === 'dfs' && $length > $depthLimit) {
        fail(422, 'validation', 'A DFS solution cannot be longer than its depth limit.', 'solution_path');
    }
} elseif (array_key_exists('solution_path', $in) && $in['solution_path'] !== null) {
    fail(422, 'validation', 'A cutoff has no solution. Send solution_path as null.', 'solution_path');
}

// BFS and A* (admissible heuristic) return optimal paths; those upgrade the puzzle's measure.
$optimal = $status === 'solved' && $algorithm !== 'dfs' && $size <= 4;
$h = heuristic($tiles, $size);
if ($optimal && $length < $h) {
    fail(422, 'validation', 'Solution is shorter than the admissible lower bound.', 'solution_path');
}

$pdo = db();
$pdo->beginTransaction();
$puzzleId = $optimal
    ? upsert_puzzle($size, $tiles, 'astar_optimal', $length, $path, null, $uid)
    : upsert_puzzle($size, $tiles, 'heuristic_bound', $h, null, null, $uid);
q('INSERT INTO solver_runs (user_id, puzzle_id, algorithm, budget, depth_limit, status, expanded, max_frontier, time_ms, solution_length, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [$uid, $puzzleId, $algorithm, $budget, $depthLimit, $status, $expanded, $frontier, (string) round($timeMs, 2), $length, now()]);
$runId = (int) $pdo->lastInsertId();
$pdo->commit();

log_event('solver_' . $algorithm, $uid, "size=$size status=$status expanded=$expanded", $timeMs);
respond(['run_id' => $runId, 'puzzle_id' => $puzzleId, 'status' => $status, 'solution_length' => $length], 201);

function run_out(array $r): array
{
    foreach (['id', 'budget', 'depth_limit', 'expanded', 'max_frontier', 'solution_length'] as $k) {
        $r[$k] = $r[$k] === null ? null : (int) $r[$k];
    }
    $r['time_ms'] = (float) $r['time_ms'];
    return $r;
}
