// BFS, DFS and A* for the sliding puzzle. Pure functions, no DOM: they run in the Web Worker
// (js/solver-worker.js) so the page never freezes, and in the Node tests.
//
// Every search takes a budget: the most nodes it may expand. Hitting it returns
// status "cutoff" with path null. A cutoff is never reported as a solution.
//
// Result: { algorithm, status: 'solved'|'cutoff', path, length, expanded, maxFrontier,
//           timeMs, budget, depthLimit }

import { applyMove, isGoal, heuristic, legalDirections, OPPOSITE, manhattan } from './puzzle.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const keyOf = (tiles) => String.fromCharCode.apply(null, tiles);
const PROGRESS_EVERY = 4000;

function result(algorithm, status, path, expanded, maxFrontier, t0, budget, depthLimit = null) {
  return {
    algorithm,
    status,
    path: status === 'solved' ? path : null,
    length: status === 'solved' ? path.length : null,
    expanded,
    maxFrontier,
    timeMs: Math.round((now() - t0) * 100) / 100,
    budget,
    depthLimit,
  };
}

function rebuild(parents, key) {
  const dirs = [];
  let link = parents.get(key);
  while (link) {
    dirs.push(link[1]);
    link = parents.get(link[0]);
  }
  return dirs.reverse().join('');
}

/**
 * Breadth-first search. Frontier: FIFO queue. Visited: Map state -> [parent, move].
 * Optimal (every move costs 1) but memory grows with every level, so it is only
 * practical on 3x3 boards and shallow 4x4 boards.
 */
export function bfs(board, { budget = 200000, onProgress } = {}) {
  const t0 = now();
  if (isGoal(board)) return result('bfs', 'solved', '', 0, 1, t0, budget);
  const size = board.size;
  const startKey = keyOf(board.tiles);
  const parents = new Map([[startKey, null]]);
  const queue = [board.tiles];
  const keys = [startKey];
  let head = 0, expanded = 0, maxFrontier = 1;

  while (head < queue.length) {
    if (expanded >= budget) return result('bfs', 'cutoff', null, expanded, maxFrontier, t0, budget);
    const tiles = queue[head];
    const key = keys[head];
    queue[head] = undefined; // let the garbage collector take visited levels
    head++;
    expanded++;
    if (onProgress && expanded % PROGRESS_EVERY === 0) onProgress(expanded, queue.length - head);

    const cur = { size, tiles };
    for (const dir of legalDirections(cur)) {
      const next = applyMove(cur, dir);
      const nk = keyOf(next.tiles);
      if (parents.has(nk)) continue;
      parents.set(nk, [key, dir]);
      if (isGoal(next)) return result('bfs', 'solved', rebuild(parents, nk), expanded, maxFrontier, t0, budget);
      queue.push(next.tiles);
      keys.push(nk);
    }
    if (queue.length - head > maxFrontier) maxFrontier = queue.length - head;
  }
  return result('bfs', 'cutoff', null, expanded, maxFrontier, t0, budget);
}

/**
 * Depth-limited depth-first search. Frontier: LIFO stack. Visited: Map state -> shallowest
 * depth seen, so a state is only re-explored when reached by a shorter route.
 * Finds A solution within depthLimit, not the shortest one.
 */
export function dfs(board, { budget = 200000, depthLimit = 40, onProgress } = {}) {
  const t0 = now();
  if (isGoal(board)) return result('dfs', 'solved', '', 0, 1, t0, budget, depthLimit);
  const size = board.size;
  const best = new Map([[keyOf(board.tiles), 0]]);
  const stack = [{ tiles: board.tiles, path: '' }];
  let expanded = 0, maxFrontier = 1;

  while (stack.length) {
    if (expanded >= budget) return result('dfs', 'cutoff', null, expanded, maxFrontier, t0, budget, depthLimit);
    const node = stack.pop();
    expanded++;
    if (onProgress && expanded % PROGRESS_EVERY === 0) onProgress(expanded, stack.length);
    if (node.path.length >= depthLimit) continue;

    const cur = { size, tiles: node.tiles };
    const last = node.path[node.path.length - 1];
    // Pushed in reverse so U is tried first; the order is fixed so runs are repeatable.
    const dirs = legalDirections(cur).filter((d) => d !== OPPOSITE[last]).reverse();
    for (const dir of dirs) {
      const next = applyMove(cur, dir);
      const path = node.path + dir;
      if (isGoal(next)) return result('dfs', 'solved', path, expanded, maxFrontier, t0, budget, depthLimit);
      const nk = keyOf(next.tiles);
      const seen = best.get(nk);
      if (seen !== undefined && seen <= path.length) continue;
      best.set(nk, path.length);
      stack.push({ tiles: next.tiles, path });
    }
    if (stack.length > maxFrontier) maxFrontier = stack.length;
  }
  return result('dfs', 'cutoff', null, expanded, maxFrontier, t0, budget, depthLimit);
}

/** Binary min-heap ordered by f, then h (prefers nodes closer to the goal on ties). */
class Heap {
  constructor() { this.items = []; }
  get size() { return this.items.length; }
  less(a, b) { return a.f < b.f || (a.f === b.f && a.h < b.h); }
  push(node) {
    const a = this.items;
    a.push(node);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop() {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * A* with f = g + h, h = Manhattan distance + linear conflict (admissible and consistent),
 * so the first time the goal is popped its path is optimal. Frontier: binary heap.
 * Visited: Map state -> best g, with [parent, move] links for the path.
 */
export function astar(board, { budget = 200000, onProgress, h = heuristic } = {}) {
  const t0 = now();
  const size = board.size;
  const startKey = keyOf(board.tiles);
  const bestG = new Map([[startKey, 0]]);
  const parents = new Map([[startKey, null]]);
  const heap = new Heap();
  const h0 = h(board);
  heap.push({ tiles: board.tiles, key: startKey, g: 0, h: h0, f: h0 });
  let expanded = 0, maxFrontier = 1;

  while (heap.size) {
    const node = heap.pop();
    if (node.g > bestG.get(node.key)) continue; // stale entry, a shorter route was found
    const cur = { size, tiles: node.tiles };
    if (isGoal(cur)) return result('astar', 'solved', rebuild(parents, node.key), expanded, maxFrontier, t0, budget);
    if (expanded >= budget) return result('astar', 'cutoff', null, expanded, maxFrontier, t0, budget);
    expanded++;
    if (onProgress && expanded % PROGRESS_EVERY === 0) onProgress(expanded, heap.size);

    for (const dir of legalDirections(cur)) {
      const next = applyMove(cur, dir);
      const nk = keyOf(next.tiles);
      const g = node.g + 1;
      const seen = bestG.get(nk);
      if (seen !== undefined && seen <= g) continue;
      bestG.set(nk, g);
      parents.set(nk, [node.key, dir]);
      const hn = h(next);
      heap.push({ tiles: next.tiles, key: nk, g, h: hn, f: g + hn });
    }
    if (heap.size > maxFrontier) maxFrontier = heap.size;
  }
  return result('astar', 'cutoff', null, expanded, maxFrontier, t0, budget);
}

export const SOLVERS = { bfs, dfs, astar };

/**
 * Next-move advice for the Magic hint. Small boards: bounded A*, exact when it finishes.
 * Otherwise (or after a cutoff) a greedy step that lowers the heuristic, labelled as an estimate.
 */
export function hint(board, { budget = 60000, avoid = null } = {}) {
  if (isGoal(board)) return null;
  if (board.size <= 4) {
    const run = astar(board, { budget });
    if (run.status === 'solved') return { dir: run.path[0], exact: true, remaining: run.length };
  }
  let bestDir = null, bestH = Infinity;
  for (const dir of legalDirections(board)) {
    if (dir === avoid) continue;
    const hn = heuristic(applyMove(board, dir));
    if (hn < bestH) { bestH = hn; bestDir = dir; }
  }
  return { dir: bestDir, exact: false, remaining: null };
}

export { manhattan };
