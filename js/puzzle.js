// Puzzle rules: pure functions, no DOM. Used by the page, the solver worker and the Node tests.
//
// A board is { size, tiles } where tiles is an array read row by row and 0 is the blank.
// Invariant (checked by assertBoard): tiles is a permutation of 0..size*size-1 with exactly one
// blank, and the board is solvable. Every function that returns a board keeps it true.
// Moves are written as the direction the BLANK travels: U, D, L, R (api/puzzle_rules.php agrees).

export const SIZES = [3, 4, 6, 8, 10];
export const OPPOSITE = { U: 'D', D: 'U', L: 'R', R: 'L' };

export function goal(size) {
  const tiles = [];
  for (let i = 1; i < size * size; i++) tiles.push(i);
  tiles.push(0);
  return { size, tiles };
}

export function isGoal(board) {
  const { tiles } = board;
  for (let i = 0; i < tiles.length - 1; i++) if (tiles[i] !== i + 1) return false;
  return tiles[tiles.length - 1] === 0;
}

export function inversions(tiles) {
  let inv = 0;
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] === 0) continue;
    for (let j = i + 1; j < tiles.length; j++) {
      if (tiles[j] !== 0 && tiles[i] > tiles[j]) inv++;
    }
  }
  return inv;
}

// Odd width: inversions must be even. Even width: a vertical move shifts a tile past size-1
// others (an odd number) and moves the blank one row, so inversions + blank row keeps its
// parity; the goal has 0 + (size-1), which is odd.
export function isSolvable(board) {
  const { size, tiles } = board;
  const inv = inversions(tiles);
  if (size % 2 === 1) return inv % 2 === 0;
  const blankRow = Math.floor(tiles.indexOf(0) / size);
  return (inv + blankRow) % 2 === 1;
}

export function isPermutation(board) {
  const { size, tiles } = board;
  if (!SIZES.includes(size) || tiles.length !== size * size) return false;
  const seen = new Set();
  for (const v of tiles) {
    if (!Number.isInteger(v) || v < 0 || v >= tiles.length || seen.has(v)) return false;
    seen.add(v);
  }
  return true;
}

export function assertBoard(board) {
  if (!isPermutation(board)) throw new Error('Board is not a permutation with one blank');
  if (!isSolvable(board)) throw new Error('Board is not solvable');
  return board;
}

export function parseTiles(text, size) {
  const tiles = String(text).trim().split(/[\s,]+/).map(Number);
  const board = { size, tiles };
  return isPermutation(board) ? board : null;
}

export const serialize = (board) => board.tiles.join(',');

/** Tile indices that may slide into the blank (its orthogonal neighbours). */
export function movableIndices(board) {
  const { size, tiles } = board;
  const b = tiles.indexOf(0);
  const r = Math.floor(b / size), c = b % size;
  const out = [];
  if (r > 0) out.push(b - size);
  if (r < size - 1) out.push(b + size);
  if (c > 0) out.push(b - 1);
  if (c < size - 1) out.push(b + 1);
  return out;
}

/** Direction the blank travels when the tile at index slides, or null if it is not adjacent. */
export function directionForTile(board, index) {
  const { size, tiles } = board;
  const b = tiles.indexOf(0);
  if (index === b - size) return 'U';
  if (index === b + size) return 'D';
  if (index === b - 1 && b % size !== 0) return 'L';
  if (index === b + 1 && index % size !== 0) return 'R';
  return null;
}

/** Applies one blank move. Returns a new board, or null when the move leaves the grid. */
export function applyMove(board, dir) {
  const { size, tiles } = board;
  const b = tiles.indexOf(0);
  const r = Math.floor(b / size), c = b % size;
  let to;
  if (dir === 'U' && r > 0) to = b - size;
  else if (dir === 'D' && r < size - 1) to = b + size;
  else if (dir === 'L' && c > 0) to = b - 1;
  else if (dir === 'R' && c < size - 1) to = b + 1;
  else return null;
  const next = tiles.slice();
  next[b] = next[to];
  next[to] = 0;
  return { size, tiles: next };
}

/** Slides the tile at index if legal. Returns { board, dir } or null; the input is never changed. */
export function moveTile(board, index) {
  const dir = directionForTile(board, index);
  if (!dir) return null;
  return { board: applyMove(board, dir), dir };
}

export function applyPath(board, path) {
  let cur = board;
  for (const dir of path) {
    cur = applyMove(cur, dir);
    if (!cur) return null;
  }
  return cur;
}

/** Legal blank directions from this board. */
export function legalDirections(board) {
  const { size, tiles } = board;
  const b = tiles.indexOf(0);
  const r = Math.floor(b / size), c = b % size;
  const out = [];
  if (r > 0) out.push('U');
  if (r < size - 1) out.push('D');
  if (c > 0) out.push('L');
  if (c < size - 1) out.push('R');
  return out;
}

// ---------------------------------------------------------------- heuristics

export function manhattan(board) {
  const { size, tiles } = board;
  let d = 0;
  for (let i = 0; i < tiles.length; i++) {
    const v = tiles[i];
    if (v === 0) continue;
    const g = v - 1;
    d += Math.abs(Math.floor(i / size) - Math.floor(g / size)) + Math.abs((i % size) - (g % size));
  }
  return d;
}

// Two tiles in their goal line but in reversed order: one must leave the line and come back,
// 2 extra moves. Removing the most-conflicting tile first keeps the count admissible.
function lineConflictCost(goals) {
  let cost = 0;
  const g = goals.slice();
  while (g.length > 1) {
    let worst = -1, worstCount = 0;
    for (let i = 0; i < g.length; i++) {
      let c = 0;
      for (let j = 0; j < g.length; j++) {
        if ((i < j && g[i] > g[j]) || (i > j && g[i] < g[j])) c++;
      }
      if (c > worstCount) { worstCount = c; worst = i; }
    }
    if (worst < 0) break;
    g.splice(worst, 1);
    cost += 2;
  }
  return cost;
}

export function linearConflict(board) {
  const { size, tiles } = board;
  let extra = 0;
  for (let line = 0; line < size; line++) {
    const row = [], col = [];
    for (let k = 0; k < size; k++) {
      let v = tiles[line * size + k];
      if (v !== 0 && Math.floor((v - 1) / size) === line) row.push((v - 1) % size);
      v = tiles[k * size + line];
      if (v !== 0 && (v - 1) % size === line) col.push(Math.floor((v - 1) / size));
    }
    extra += lineConflictCost(row) + lineConflictCost(col);
  }
  return extra;
}

/** Admissible estimate of the moves left: never above the optimal count. */
export const heuristic = (board) => manhattan(board) + linearConflict(board);

// ---------------------------------------------------------------- seeded randomness

/** mulberry32: small seeded generator so a board can be reproduced from its seed. */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const newSeed = () => Math.floor(Math.random() * 4294967295);
