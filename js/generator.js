// Difficulty-targeted puzzle generation.
//
// How difficulty is measured (and verified by the server in api/puzzle_rules.php):
//   3x3 and 4x4 -> the exact optimal solution length, found by A* (method "astar_optimal").
//   larger, or when A* hits its budget -> Manhattan + linear conflict, an admissible lower
//   bound on that length (method "heuristic_bound").
//
// How a board is made: a seeded walk of legal blank moves from the solved board, so every
// board is solvable by construction. The walk is steered: while the heuristic is below the
// target band it usually takes the move that raises it most, above the band the move that
// lowers it, and otherwise a random legal move. The result is measured, and rejected and
// retried until the measurement lands in the requested band.

import { goal, applyMove, legalDirections, heuristic, OPPOSITE, rng, isSolvable, isGoal, newSeed } from './puzzle.js';
import { astar } from './solvers.js';

export const DIFFICULTIES = ['easy', 'medium', 'hard'];

/** Same table as difficulty_band() in api/puzzle_rules.php. */
export function difficultyBand(size, method) {
  if (method === 'astar_optimal') {
    if (size === 3) return { easy: [4, 10], medium: [11, 18], hard: [19, 31] };
    return { easy: [6, 14], medium: [15, 24], hard: [25, 80] };
  }
  if (size === 3) return { easy: [2, 8], medium: [9, 14], hard: [15, 31] };
  if (size === 4) return { easy: [4, 12], medium: [13, 20], hard: [21, 80] };
  return { easy: [size, 3 * size], medium: [3 * size + 1, 7 * size], hard: [7 * size + 1, 60 * size] };
}

export function difficultyLabel(size, method, value) {
  const bands = difficultyBand(size, method);
  if (value < bands.easy[0]) return 'easy';
  for (const label of DIFFICULTIES) {
    const [lo, hi] = bands[label];
    if (value >= lo && value <= hi) return label;
  }
  return 'hard';
}

const MEASURE_BUDGET = { 3: 200000, 4: 120000 };

/** Exact optimum when A* finishes within budget, else the heuristic bound. */
export function measure(board) {
  if (board.size <= 4) {
    const run = astar(board, { budget: MEASURE_BUDGET[board.size] });
    if (run.status === 'solved') {
      return { method: 'astar_optimal', value: run.length, path: run.path, expanded: run.expanded };
    }
  }
  return { method: 'heuristic_bound', value: heuristic(board), path: null, expanded: 0 };
}

/** One steered step. Returns the chosen direction. */
function steer(board, last, band, rand) {
  const dirs = legalDirections(board).filter((d) => d !== OPPOSITE[last]);
  const h = heuristic(board);
  const greedy = rand() < 0.8;
  if (greedy && (h < band[0] || h > band[1])) {
    const wantUp = h < band[0];
    let pick = dirs[0], pickH = wantUp ? -Infinity : Infinity;
    for (const d of dirs) {
      const hn = heuristic(applyMove(board, d));
      if (wantUp ? hn > pickH : hn < pickH) { pick = d; pickH = hn; }
    }
    return pick;
  }
  return dirs[Math.floor(rand() * dirs.length)];
}

/**
 * generate({ size, difficulty, seed }) ->
 *   { board, seed, difficulty (measured label), requested, method, value, solutionPath,
 *     walk, attempts, timeMs, hit }
 * hit is false when no attempt landed in the band; difficulty then reports what was measured.
 */
export function generate({ size, difficulty, seed = newSeed(), maxAttempts = 30 }) {
  const t0 = Date.now();
  const rand = rng(seed);
  const boundBand = difficultyBand(size, 'heuristic_bound')[difficulty];
  const exactBand = difficultyBand(size, 'astar_optimal')[difficulty];
  const maxSteps = size <= 4 ? 300 : 30 * size * size;
  let closest = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let board = goal(size);
    let last = null;
    let steps = 0;
    const minSteps = size * 2;
    while (steps < maxSteps) {
      const dir = steer(board, last, boundBand, rand);
      board = applyMove(board, dir);
      last = dir;
      steps++;
      const h = heuristic(board);
      if (steps >= minSteps && h >= boundBand[0] && h <= boundBand[1]) break;
    }
    if (isGoal(board)) continue;

    let m = measure(board);
    let band = m.method === 'astar_optimal' ? exactBand : boundBand;
    // Measured too easy: keep walking a few steered steps instead of starting over.
    for (let extra = 0; extra < 8 && m.value < band[0]; extra++) {
      for (let k = 0; k < 2; k++) {
        const dir = steer(board, last, [band[0], Infinity], rand);
        board = applyMove(board, dir);
        last = dir;
        steps++;
      }
      m = measure(board);
      band = m.method === 'astar_optimal' ? exactBand : boundBand;
    }
    const out = {
      board,
      seed,
      requested: difficulty,
      difficulty: difficultyLabel(size, m.method, m.value),
      method: m.method,
      value: m.value,
      solutionPath: m.path,
      walk: steps,
      attempts: attempt,
      timeMs: Date.now() - t0,
      hit: m.value >= band[0] && m.value <= band[1],
    };
    if (!isSolvable(board)) throw new Error('generator produced an unsolvable board'); // cannot happen: legal moves only
    if (out.hit) return out;
    const miss = m.value < band[0] ? band[0] - m.value : m.value - band[1];
    if (!closest || miss < closest.miss) closest = { out, miss };
  }
  closest.out.timeMs = Date.now() - t0;
  return closest.out;
}
