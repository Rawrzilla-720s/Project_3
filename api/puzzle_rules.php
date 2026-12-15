<?php
// Server-side copy of the puzzle rules. The browser is never trusted: every board, move list
// and solver result is re-checked here before it is written to MySQL.
//
// Board: array of ints read row by row, 0 = blank. Moves: one letter per step, the direction
// the BLANK travels (U, D, L, R). Mirrors js/puzzle.js; tests/api_test.php checks both agree.

const PUZZLE_SIZES = [3, 4, 6, 8, 10];
const PUZZLE_MODES = ['snowfall', 'aurora', 'workshop'];
const PUZZLE_DIFFICULTIES = ['easy', 'medium', 'hard'];

/** Parses "1,2,3,...,0". Returns the int array, or null unless it is a permutation of 0..n*n-1. */
function parse_tiles($raw, int $size): ?array
{
    if (!is_string($raw) || strlen($raw) > 400 || !in_array($size, PUZZLE_SIZES, true)) {
        return null;
    }
    $parts = explode(',', $raw);
    $count = $size * $size;
    if (count($parts) !== $count) {
        return null;
    }
    $tiles = [];
    $seen = [];
    foreach ($parts as $p) {
        if (!preg_match('/^\d{1,3}$/', $p)) {
            return null;
        }
        $v = (int) $p;
        if ($v >= $count || isset($seen[$v])) {
            return null;
        }
        $seen[$v] = true;
        $tiles[] = $v;
    }
    return $tiles;
}

function goal_tiles(int $size): array
{
    $count = $size * $size;
    $goal = range(1, $count - 1);
    $goal[] = 0;
    return $goal;
}

function is_goal(array $tiles): bool
{
    return $tiles === goal_tiles((int) sqrt(count($tiles)));
}

/**
 * Parity rule. Odd width: solvable iff the inversion count is even.
 * Even width: every vertical blank move changes inversions by (size-1), an odd number, and the
 * blank's row by one, so (inversions + blank row from the top) keeps its parity. The goal has
 * 0 inversions and the blank on row size-1, so that sum must be odd.
 */
function is_solvable(array $tiles, int $size): bool
{
    $inv = 0;
    $n = count($tiles);
    for ($i = 0; $i < $n; $i++) {
        if ($tiles[$i] === 0) {
            continue;
        }
        for ($j = $i + 1; $j < $n; $j++) {
            if ($tiles[$j] !== 0 && $tiles[$i] > $tiles[$j]) {
                $inv++;
            }
        }
    }
    if ($size % 2 === 1) {
        return $inv % 2 === 0;
    }
    $blankRow = intdiv(array_search(0, $tiles, true), $size);
    return ($inv + $blankRow) % 2 === 1;
}

/** Applies a move string. Returns the new board, or null at the first illegal step. */
function apply_path(array $tiles, int $size, string $path): ?array
{
    $blank = array_search(0, $tiles, true);
    $len = strlen($path);
    for ($k = 0; $k < $len; $k++) {
        $row = intdiv($blank, $size);
        $col = $blank % $size;
        switch ($path[$k]) {
            case 'U': if ($row === 0) { return null; } $to = $blank - $size; break;
            case 'D': if ($row === $size - 1) { return null; } $to = $blank + $size; break;
            case 'L': if ($col === 0) { return null; } $to = $blank - 1; break;
            case 'R': if ($col === $size - 1) { return null; } $to = $blank + 1; break;
            default: return null;
        }
        $tiles[$blank] = $tiles[$to];
        $tiles[$to] = 0;
        $blank = $to;
    }
    return $tiles;
}

/** Manhattan distance plus linear conflicts. Admissible: never above the optimal move count. */
function heuristic(array $tiles, int $size): int
{
    $md = 0;
    $n = count($tiles);
    for ($i = 0; $i < $n; $i++) {
        $v = $tiles[$i];
        if ($v === 0) {
            continue;
        }
        $g = $v - 1;
        $md += abs(intdiv($i, $size) - intdiv($g, $size)) + abs($i % $size - $g % $size);
    }
    return $md + linear_conflict($tiles, $size);
}

function linear_conflict(array $tiles, int $size): int
{
    $extra = 0;
    for ($line = 0; $line < $size; $line++) {
        // Row $line: tiles whose goal row is this row, listed by current column -> goal column.
        $row = [];
        $col = [];
        for ($k = 0; $k < $size; $k++) {
            $v = $tiles[$line * $size + $k];
            if ($v !== 0 && intdiv($v - 1, $size) === $line) {
                $row[] = ($v - 1) % $size;
            }
            $v = $tiles[$k * $size + $line];
            if ($v !== 0 && ($v - 1) % $size === $line) {
                $col[] = intdiv($v - 1, $size);
            }
        }
        $extra += line_conflict_cost($row) + line_conflict_cost($col);
    }
    return $extra;
}

/** Goal positions in current order. Removes the most-conflicting tile until none conflict; 2 moves each. */
function line_conflict_cost(array $goals): int
{
    $cost = 0;
    while (count($goals) > 1) {
        $m = count($goals);
        $worst = -1;
        $worstCount = 0;
        for ($i = 0; $i < $m; $i++) {
            $c = 0;
            for ($j = 0; $j < $m; $j++) {
                if (($i < $j && $goals[$i] > $goals[$j]) || ($i > $j && $goals[$i] < $goals[$j])) {
                    $c++;
                }
            }
            if ($c > $worstCount) {
                $worstCount = $c;
                $worst = $i;
            }
        }
        if ($worst < 0) {
            break;
        }
        array_splice($goals, $worst, 1);
        $cost += 2;
    }
    return $cost;
}

/**
 * Difficulty bands. 'astar_optimal' values are exact optimal lengths (3x3, 4x4);
 * 'heuristic_bound' values are the admissible heuristic, a lower bound (larger boards).
 * Same table as DIFFICULTY_BANDS in js/generator.js.
 */
function difficulty_band(int $size, string $method): array
{
    if ($method === 'astar_optimal') {
        if ($size === 3) {
            return ['easy' => [4, 10], 'medium' => [11, 18], 'hard' => [19, 31]];
        }
        return ['easy' => [6, 14], 'medium' => [15, 24], 'hard' => [25, 80]];
    }
    if ($size === 3) {
        return ['easy' => [2, 8], 'medium' => [9, 14], 'hard' => [15, 31]];
    }
    if ($size === 4) {
        return ['easy' => [4, 12], 'medium' => [13, 20], 'hard' => [21, 80]];
    }
    return ['easy' => [$size, 3 * $size], 'medium' => [3 * $size + 1, 7 * $size], 'hard' => [7 * $size + 1, 60 * $size]];
}

/** Label for a measured value; values outside every band clamp to the nearest end. */
function difficulty_label(int $size, string $method, int $value): string
{
    $bands = difficulty_band($size, $method);
    if ($value < $bands['easy'][0]) {
        return 'easy';
    }
    foreach ($bands as $label => $range) {
        if ($value >= $range[0] && $value <= $range[1]) {
            return $label;
        }
    }
    return 'hard';
}

function difficulty_rank(string $label): int
{
    return array_search($label, PUZZLE_DIFFICULTIES, true);
}

/** Magic allowance per run: harder puzzles allow fewer uses. */
function magic_cap(string $difficulty): int
{
    return ['easy' => 3, 'medium' => 2, 'hard' => 1][$difficulty];
}

/**
 * Performance theme rule. Average efficiency (optimal / moves) over the player's last three
 * completed runs with a verified optimum. At or above 0.85 earns the Aurora theme.
 */
const AURORA_THRESHOLD = 0.85;

function performance_theme(array $efficiencies): array
{
    if (count($efficiencies) < 3) {
        return ['time', 'fewer than 3 verified runs'];
    }
    // Rounded to the column's 4 decimals so 0.85 exactly is not lost to float error.
    $avg = round(array_sum($efficiencies) / count($efficiencies), 4);
    $text = sprintf('avg efficiency %.2f over last 3 runs', $avg);
    return $avg >= AURORA_THRESHOLD ? ['aurora', $text . ' >= 0.85'] : ['time', $text . ' < 0.85'];
}
