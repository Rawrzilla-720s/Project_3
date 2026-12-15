<?php
// GET api/analytics.php -> computed from stored rows only, with sample sizes.
//   algorithms : per algorithm and board size: runs, solved, cutoffs, mean expanded / time / length
//   player     : the signed-in player's runs by status, means over completed runs, recent efficiency
//   puzzles    : most played boards
//   system     : request and solver timings recorded in analytics_events

require_once __DIR__ . '/lib.php';

require_method('GET');
$uid = current_user_id();

// Board size lives on the puzzle, not the run, so the run joins its puzzle.
$algorithms = q("SELECT r.algorithm, p.size, COUNT(*) AS runs,
                        SUM(CASE WHEN r.status = 'solved' THEN 1 ELSE 0 END) AS solved,
                        SUM(CASE WHEN r.status = 'cutoff' THEN 1 ELSE 0 END) AS cutoffs,
                        -- Means cover solved runs only; a cutoff stopped at its budget and is
                        -- counted in its own column instead of dragging the averages down.
                        AVG(CASE WHEN r.status = 'solved' THEN r.expanded END) AS mean_expanded,
                        AVG(CASE WHEN r.status = 'solved' THEN r.time_ms END) AS mean_time_ms,
                        AVG(r.solution_length) AS mean_length
                 FROM solver_runs r JOIN puzzles p ON p.id = r.puzzle_id
                 GROUP BY r.algorithm, p.size ORDER BY p.size, r.algorithm")->fetchAll();

$puzzles = q('SELECT id, size, difficulty, difficulty_value, measure_method, times_played
              FROM puzzles ORDER BY times_played DESC, id ASC LIMIT ?', [5])->fetchAll();

$system = q("SELECT event_type, COUNT(*) AS events, AVG(duration_ms) AS mean_ms, MAX(duration_ms) AS max_ms
             FROM analytics_events GROUP BY event_type ORDER BY event_type")->fetchAll();

$player = null;
if ($uid !== null) {
    $byStatus = q('SELECT status, COUNT(*) AS runs FROM game_sessions WHERE user_id = ? GROUP BY status', [$uid])->fetchAll();
    $bySize = q("SELECT size, difficulty, COUNT(*) AS runs, AVG(moves) AS mean_moves, AVG(time_ms) AS mean_time_ms,
                        AVG(efficiency) AS mean_efficiency, SUM(assisted) AS assisted_runs
                 FROM game_sessions WHERE user_id = ? AND status = 'completed'
                 GROUP BY size, difficulty ORDER BY size, difficulty", [$uid])->fetchAll();
    $recent = q("SELECT id, size, difficulty, moves, optimal_length, efficiency, time_ms, ended_at
                 FROM game_sessions WHERE user_id = ? AND status = 'completed'
                 ORDER BY ended_at DESC, id DESC LIMIT ?", [$uid, 10])->fetchAll();
    $player = ['by_status' => $byStatus, 'by_size' => $bySize, 'recent' => array_reverse($recent)];
}

respond([
    'algorithms' => numeric($algorithms),
    'puzzles'    => numeric($puzzles),
    'system'     => numeric($system),
    'player'     => $player === null ? null : [
        'by_status' => numeric($player['by_status']),
        'by_size'   => numeric($player['by_size']),
        'recent'    => numeric($player['recent']),
    ],
]);

/** PDO returns numbers as strings; convert numeric columns, keep labels as text. */
function numeric(array $rows): array
{
    $text = ['algorithm', 'event_type', 'difficulty', 'measure_method', 'status', 'ended_at'];
    return array_map(function ($r) use ($text) {
        foreach ($r as $k => $v) {
            if ($v !== null && !in_array($k, $text, true) && is_numeric($v)) {
                $r[$k] = $v + 0;
            }
        }
        return $r;
    }, $rows);
}
