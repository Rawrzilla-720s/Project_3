// Makes a board of a requested difficulty.
// Seeded walk of legal moves from the goal, so every board is solvable. Then it's measured:
// exact A* length on 3x3/4x4, heuristic lower bound on bigger boards.

import { goal, applyMove, legalDirections, heuristic, OPPOSITE, rng, isSolvable, isGoal, newSeed } from './puzzle.js';
import { astar } from './solvers.js';

export const DIFFICULTIES = ['easy', 'medium', 'hard'];

// Keep in sync with difficulty_band() in api/puzzle_rules.php.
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

export function measure(board) {
  if (board.size <= 4) {
    const run = astar(board, { budget: MEASURE_BUDGET[board.size] });
    if (run.status === 'solved') {
      return { method: 'astar_optimal', value: run.length, path: run.path, expanded: run.expanded };
    }
  }
  return { method: 'heuristic_bound', value: heuristic(board), path: null, expanded: 0 };
}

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

// hit is false if no attempt landed in the band.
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
    // too easy: keep walking instead of restarting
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
    if (!isSolvable(board)) throw new Error('generator produced an unsolvable board');
    if (out.hit) return out;
    const miss = m.value < band[0] ? band[0] - m.value : m.value - band[1];
    if (!closest || miss < closest.miss) closest = { out, miss };
  }
  closest.out.timeMs = Date.now() - t0;
  return closest.out;
}
