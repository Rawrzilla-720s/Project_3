// Engine, solver and rule tests. Run: node --test tests/engine.test.mjs  (or npm test)
//
// Regression pair for the solvability invariant:
//   node --test tests/engine.test.mjs                  -> passes (boards come from legal moves)
//   BROKEN_SHUFFLE=1 node --test tests/engine.test.mjs -> "every shuffled board is solvable" FAILS,
//      because the naive approach (random permutation) produces unsolvable boards about half
//      the time. That is the bug the legal-move generator exists to prevent.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  goal, isGoal, isSolvable, applyMove, applyPath, moveTile, movableIndices, parseTiles, serialize,
  heuristic, manhattan, rng, assertBoard,
} from '../js/puzzle.js';
import { bfs, dfs, astar, hint } from '../js/solvers.js';
import { generate, difficultyBand, difficultyLabel, measure } from '../js/generator.js';
import { resolveTheme, performanceTheme } from '../js/theme.js';

const RECORDED = parseTiles('5,3,8,7,4,2,1,0,6', 3); // seed 2026, optimal 19

// ---------------------------------------------------------------- moves

test('legal move: tile next to the blank slides and one move is recorded', () => {
  const start = parseTiles('1,2,3,4,5,6,7,0,8', 3);
  const res = moveTile(start, 8); // tile 8 sits right of the blank
  assert.equal(res.dir, 'R');
  assert.deepEqual(res.board.tiles, [1, 2, 3, 4, 5, 6, 7, 8, 0]);
  assert.ok(isGoal(res.board));
});

test('illegal move: a tile not next to the blank is refused and the board is unchanged', () => {
  const start = parseTiles('1,2,3,4,5,6,7,0,8', 3);
  const before = serialize(start);
  assert.equal(moveTile(start, 0), null); // tile 1, far corner
  assert.equal(serialize(start), before);
});

test('blank cannot leave the grid, and row wrap-around is not a move', () => {
  const g = goal(4); // blank bottom-right
  assert.equal(applyMove(g, 'D'), null);
  assert.equal(applyMove(g, 'R'), null);
  const b = parseTiles('1,2,3,0,4,5,6,7,8,9,10,11,12,13,14,15', 4); // blank at end of row 0
  assert.equal(moveTile(b, 4), null, 'index 4 is the next row, not a neighbour');
});

test('movable tiles: corner blank has 2, centre blank has 4', () => {
  assert.equal(movableIndices(goal(3)).length, 2);
  assert.equal(movableIndices(parseTiles('1,2,3,4,0,5,6,7,8', 3)).length, 4);
});

test('solved-state detection', () => {
  for (const n of [3, 4, 6, 8, 10]) assert.ok(isGoal(goal(n)));
  assert.ok(!isGoal(applyMove(goal(4), 'U')));
});

// ---------------------------------------------------------------- solvability invariant

test('parity check: swapping two tiles makes any board unsolvable', () => {
  for (const n of [3, 4, 6, 8, 10]) {
    const t = goal(n).tiles.slice();
    [t[0], t[1]] = [t[1], t[0]];
    assert.equal(isSolvable({ size: n, tiles: t }), false, `${n}x${n}`);
    assert.throws(() => assertBoard({ size: n, tiles: t }));
  }
});

function naiveShuffle(size, rand) {
  const t = goal(size).tiles.slice();
  for (let i = t.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [t[i], t[j]] = [t[j], t[i]];
  }
  return { size, tiles: t };
}

test('every shuffled board is solvable (all sizes, 40 seeds each)', () => {
  const broken = process.env.BROKEN_SHUFFLE === '1';
  for (const size of [3, 4, 6, 8, 10]) {
    for (let s = 1; s <= 40; s++) {
      const board = broken ? naiveShuffle(size, rng(s)) : generate({ size, difficulty: 'easy', seed: s }).board;
      assert.ok(isSolvable(board), `${size}x${size} seed ${s}: ${serialize(board)}`);
    }
  }
});

test('reproducible: the same seed makes the same board', () => {
  const a = generate({ size: 4, difficulty: 'medium', seed: 4370 });
  const b = generate({ size: 4, difficulty: 'medium', seed: 4370 });
  assert.equal(serialize(a.board), serialize(b.board));
});

// ---------------------------------------------------------------- heuristic

test('heuristic is admissible: never above the BFS optimum (100 random 3x3 boards)', () => {
  for (let s = 1; s <= 100; s++) {
    const board = generate({ size: 3, difficulty: ['easy', 'medium', 'hard'][s % 3], seed: s }).board;
    const opt = bfs(board, { budget: 200000 }).length;
    assert.ok(manhattan(board) <= heuristic(board));
    assert.ok(heuristic(board) <= opt, `seed ${s}: h=${heuristic(board)} optimal=${opt}`);
  }
});

// ---------------------------------------------------------------- solvers

test('recorded board: BFS and A* agree on the optimum (19); DFS finds a valid longer path', () => {
  const b = bfs(RECORDED, { budget: 200000 });
  const a = astar(RECORDED, { budget: 200000 });
  const d = dfs(RECORDED, { budget: 200000, depthLimit: 40 });
  assert.equal(b.status, 'solved');
  assert.equal(a.status, 'solved');
  assert.equal(b.length, 19);
  assert.equal(a.length, 19);
  assert.ok(isGoal(applyPath(RECORDED, a.path)));
  assert.ok(isGoal(applyPath(RECORDED, d.path)));
  assert.ok(d.length >= 19 && d.length <= 40);
  assert.ok(a.expanded < b.expanded, 'A* should expand fewer nodes than BFS');
});

test('low budget is a cutoff with no path, never a solution', () => {
  for (const solver of [bfs, dfs, astar]) {
    const r = solver(RECORDED, { budget: 50, depthLimit: 40 });
    assert.equal(r.status, 'cutoff', r.algorithm);
    assert.equal(r.path, null);
    assert.equal(r.length, null);
    assert.ok(r.expanded <= 50);
  }
});

test('DFS respects its depth limit (a limit below the optimum cannot solve)', () => {
  const r = dfs(RECORDED, { budget: 500000, depthLimit: 18 });
  assert.equal(r.status, 'cutoff');
});

test('solvers handle an already-solved board', () => {
  for (const solver of [bfs, dfs, astar]) {
    const r = solver(goal(3), { budget: 10 });
    assert.equal(r.status, 'solved');
    assert.equal(r.length, 0);
  }
});

test('hint: exact first step on small boards, labelled estimate on large ones', () => {
  const h3 = hint(RECORDED);
  assert.equal(h3.exact, true);
  assert.equal(h3.remaining, 19);
  assert.equal(astar(applyMove(RECORDED, h3.dir)).length, 18);
  const big = generate({ size: 8, difficulty: 'medium', seed: 3 }).board;
  const h8 = hint(big);
  assert.equal(h8.exact, false);
  assert.ok(applyMove(big, h8.dir));
});

// ---------------------------------------------------------------- generation

test('generated difficulty lands in the requested band, measured not guessed', () => {
  for (const size of [3, 4]) {
    for (const d of ['easy', 'medium', 'hard']) {
      for (let s = 1; s <= 8; s++) {
        const g = generate({ size, difficulty: d, seed: s * 101 });
        const band = difficultyBand(size, g.method)[d];
        assert.ok(g.hit, `${size}x${size} ${d} seed ${s * 101}`);
        assert.ok(g.value >= band[0] && g.value <= band[1]);
        if (g.method === 'astar_optimal') {
          assert.equal(g.solutionPath.length, g.value);
          assert.ok(isGoal(applyPath(g.board, g.solutionPath)));
        }
      }
    }
  }
});

test('large boards use the heuristic lower bound and say so', () => {
  const g = generate({ size: 10, difficulty: 'hard', seed: 9 });
  assert.equal(g.method, 'heuristic_bound');
  assert.equal(g.value, heuristic(g.board));
  assert.equal(g.solutionPath, null);
});

test('difficulty labels clamp outside the bands', () => {
  assert.equal(difficultyLabel(3, 'astar_optimal', 2), 'easy');
  assert.equal(difficultyLabel(3, 'astar_optimal', 10), 'easy');
  assert.equal(difficultyLabel(3, 'astar_optimal', 11), 'medium');
  assert.equal(difficultyLabel(4, 'astar_optimal', 99), 'hard');
  assert.equal(measure(RECORDED).value, 19);
});

// ---------------------------------------------------------------- theme rule boundaries

test('theme: 17:59 is day, 18:00 is night, 05:59 night, 06:00 day', () => {
  assert.equal(resolveTheme({ hour: 17 }).name, 'day');
  assert.equal(resolveTheme({ hour: 18 }).name, 'night');
  assert.equal(resolveTheme({ hour: 5 }).name, 'night');
  assert.equal(resolveTheme({ hour: 6 }).name, 'day');
});

test('theme: efficiency 0.85 earns aurora, 0.8499 does not, fewer than 3 runs never does', () => {
  assert.equal(performanceTheme([0.85, 0.85, 0.85]).earned, 'aurora');
  assert.equal(performanceTheme([0.85, 0.85, 0.8497]).earned, 'time');
  assert.equal(performanceTheme([1, 1]).earned, 'time');
  assert.equal(performanceTheme([0.2, 1, 1, 1]).earned, 'aurora', 'only the last 3 count');
});

test('theme precedence: saved preference beats earned aurora beats time of day', () => {
  assert.equal(resolveTheme({ mode: 'day', earned: 'aurora', hour: 23 }).name, 'day');
  assert.equal(resolveTheme({ mode: 'auto', earned: 'aurora', hour: 12 }).name, 'aurora');
  assert.equal(resolveTheme({ mode: 'auto', earned: 'time', hour: 12 }).name, 'day');
});

// Additional engine verification tests.

test('generate is deterministic across sizes and difficulties', () => {
  for (const size of [3, 4]) {
    for (const difficulty of ['easy', 'medium', 'hard']) {
      const options = { size, difficulty, seed: 2026 };
      const first = generate(options).board;
      const second = generate(options).board;

      assert.deepEqual(first, second);
    }
  }
});

test('heuristic never exceeds A* solution length for 30 seeded boards', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const difficulty = ['easy', 'medium', 'hard'][seed % 3];
    const board = generate({ size: 3, difficulty, seed }).board;
    const result = astar(board, { budget: 200000 });

    assert.equal(result.status, 'solved');
    assert.ok(heuristic(board) <= result.length, `Seed ${seed}`);
  }
});

test('4x4 board accepts only tiles adjacent to the blank', () => {
  const board = parseTiles('1,2,3,4,5,0,6,7,8,9,10,11,12,13,14,15', 4);
  const adjacent = [1, 4, 6, 9];
  const before = serialize(board);

  for (let index = 0; index < 16; index++) {
    const result = moveTile(board, index);

    if (adjacent.includes(index)) {
      assert.ok(result, `Index ${index} should move`);
    } else {
      assert.equal(result, null, `Index ${index} should be refused`);
    }

    assert.equal(serialize(board), before);
  }
});
