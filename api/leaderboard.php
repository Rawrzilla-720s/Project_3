<?php
// GET api/leaderboard.php?size=4&difficulty=medium&assisted=0&limit=10
// Format: fewest moves, then shorter time, then earlier finish, then lower run id (deterministic).
// Sizes, difficulties and assisted/unassisted runs are never mixed in one table.

require_once __DIR__ . '/lib.php';

require_method('GET');
$size = query_int('size', 4, 3, 10);
if (!in_array($size, PUZZLE_SIZES, true)) {
    fail(422, 'validation', 'size must be 3, 4, 6, 8 or 10.', 'size');
}
$difficulty = $_GET['difficulty'] ?? 'easy';
if (!in_array($difficulty, PUZZLE_DIFFICULTIES, true)) {
    fail(422, 'validation', 'difficulty must be easy, medium or hard.', 'difficulty');
}
$assisted = query_int('assisted', 0, 0, 1);
$limit = query_int('limit', 10, 1, 50);

$rows = q("SELECT u.username, s.mode, s.moves, s.time_ms, s.optimal_length, s.efficiency, s.ended_at
           FROM game_sessions s JOIN users u ON u.id = s.user_id
           WHERE s.status = 'completed' AND s.size = ? AND s.difficulty = ? AND s.assisted = ?
           ORDER BY s.moves ASC, s.time_ms ASC, s.ended_at ASC, s.id ASC
           LIMIT ?", [$size, $difficulty, $assisted, $limit])->fetchAll();

respond([
    'size' => $size,
    'difficulty' => $difficulty,
    'assisted' => (bool) $assisted,
    'order' => 'moves asc, time asc, finished asc',
    'rows' => array_map(function ($r) {
        return [
            'username'       => $r['username'],
            'mode'           => $r['mode'],
            'moves'          => (int) $r['moves'],
            'time_ms'        => (int) $r['time_ms'],
            'optimal_length' => $r['optimal_length'] === null ? null : (int) $r['optimal_length'],
            'efficiency'     => $r['efficiency'] === null ? null : (float) $r['efficiency'],
            'ended_at'       => $r['ended_at'],
        ];
    }, $rows),
]);
