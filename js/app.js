// Page controller. Owns all client state (the `state` object below), turns input into
// state transitions through js/puzzle.js, renders, and talks to PHP only through js/api.js.
//
//   input (click / key / swipe) -> tryTile / tryBlankMove -> puzzle.applyMove (pure)
//   -> commit() updates state.run -> render() -> on solve, finish() -> api.completeSession
//   -> PHP replays the moves -> MySQL -> response drives magic, gifts, story, theme

import { goal, isGoal, applyMove, moveTile, movableIndices, parseTiles, serialize, isSolvable,
         isPermutation, heuristic, newSeed, OPPOSITE } from './puzzle.js';
import { difficultyLabel } from './generator.js';
import { resolveTheme, performanceTheme } from './theme.js';
import { api, setCsrf, describeFailure, describeLoad, simulation } from './api.js';
import { Soundscape } from './audio.js';

// ---------------------------------------------------------------- constants

const MODES = {
  snowfall: { art: 'img/snowfall.svg', name: 'Snowfall Village', numbers: true,
    note: 'Practice. Numbers on, and the tiles that can move are outlined.' },
  aurora: { art: 'img/aurora.svg', name: 'Aurora Ridge', numbers: false,
    note: 'Measured. Numbers off, with a live count of the moves left from the estimate A* uses.' },
  workshop: { art: 'img/workshop.svg', name: 'Toy Workshop', numbers: true,
    note: 'Race the elf. Your moves against the shortest solution A* found.' },
};
const MAGIC_CAP = { easy: 3, medium: 2, hard: 1 };
const PREVIEW_MS = 3000;
const RECORDED_BOARD = { size: 3, tiles: '5,3,8,7,4,2,1,0,6' }; // seed 2026, optimal 19

// ---------------------------------------------------------------- state (single owner)

const state = {
  online: null,            // null unknown, true reachable, false unreachable
  user: null, profile: null, prefs: null,
  settings: { mode: 'snowfall', size: 4, difficulty: 'medium', showNumbers: true },
  puzzle: null,            // { start, seed, label, requested, method, value, solutionPath, hit, mode }
  run: null,               // { board, path, status, startedAt, elapsed, sessionId, sessionPromise, magicUsed, assisted, h0 }
  visitMagic: 3,           // guests: in-memory only
  visitResults: [],        // results that could not be saved this visit
  lastCompletedSession: null,
  lab: { key: '', results: [], running: false },
};

const sound = new Soundscape();
const $ = (id) => document.getElementById(id);
// A set of radio buttons used like a <select>: read or set .value, listen for 'change'.
function radioGroup(name) {
  const inputs = [...document.querySelectorAll(`input[type="radio"][name="${name}"]`)];
  return {
    get value() { const on = inputs.find((i) => i.checked); return on ? on.value : ''; },
    set value(v) { for (const i of inputs) i.checked = i.value === String(v); },
    addEventListener(type, fn) { for (const i of inputs) i.addEventListener(type, fn); },
  };
}
const els = {
  board: $('board'), preview: $('preview'), win: $('win'), winDetail: $('winDetail'), status: $('status'),
  mode: radioGroup('mode'), size: radioGroup('size'), difficulty: radioGroup('difficulty'), modeNote: $('modeNote'),
  time: $('timeOut'), moves: $('movesOut'), diff: $('difficultyOut'), optimal: $('optimalOut'),
  magicBalance: $('magicBalance'), magicLeft: $('magicLeft'), hint: $('hintBtn'), previewBtn: $('previewBtn'),
  numbers: $('numbersToggle'), seed: $('seedOut'), start: $('startOut'), method: $('methodOut'), session: $('sessionOut'),
  newBtn: $('newBtn'), reset: $('resetBtn'), banner: $('connBanner'), connNote: $('connNote'),
  themeNote: $('themeNote'), soundBtn: $('soundBtn'),
};

// ---------------------------------------------------------------- worker

const worker = new Worker(new URL('./solver-worker.js', import.meta.url), { type: 'module' });
const pending = new Map();
let nextJob = 1;
worker.onmessage = (e) => {
  const job = pending.get(e.data.id);
  if (!job) return;
  if (e.data.type === 'progress') { if (job.onProgress) job.onProgress(e.data); return; }
  pending.delete(e.data.id);
  if (e.data.type === 'done') job.resolve(e.data.result); else job.reject(new Error(e.data.message));
};
function ask(message, onProgress) {
  return new Promise((resolve, reject) => {
    const id = nextJob++;
    pending.set(id, { resolve, reject, onProgress });
    worker.postMessage({ ...message, id });
  });
}

// ---------------------------------------------------------------- small helpers

function say(el, text, tone = '') {
  el.textContent = text;
  el.classList.toggle('bad', tone === 'bad');
  el.classList.toggle('good', tone === 'good');
}
const fmtTime = (ms) => (ms / 1000).toFixed(1) + ' s';
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
// Stored times are UTC "YYYY-MM-DD HH:MM:SS"; show the date in the reader's locale.
const fmtDate = (s) => { const d = new Date(String(s).replace(' ', 'T') + 'Z'); return isNaN(d) ? String(s).slice(0, 10) : dateFormat.format(d); };
const pct = (x) => (x === null || x === undefined ? '–' : Math.round(x * 100) + '%');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const signedIn = () => !!state.user;
const dirWord = { U: 'down', D: 'up', L: 'right', R: 'left' }; // blank direction -> the tile's direction

function blankNeighbour(board, dir) {
  const b = board.tiles.indexOf(0);
  return { U: b - board.size, D: b + board.size, L: b - 1, R: b + 1 }[dir];
}

// ---------------------------------------------------------------- board rendering

let tileEls = new Map();

function buildBoard() {
  const { size } = state.puzzle.start;
  const art = MODES[state.puzzle.mode].art;
  // The stage around the board takes the colours of this board's artwork.
  document.documentElement.dataset.mode = state.puzzle.mode;
  $('modeTitle').textContent = MODES[state.puzzle.mode].name;
  syncThemeColor();
  els.board.replaceChildren();
  tileEls = new Map();
  els.board.classList.remove('solved');
  els.board.classList.add('instant'); // new tiles appear in place; only real moves animate
  for (let v = 0; v < size * size; v++) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'tile' + (v === 0 ? ' blank' : '');
    el.dataset.value = String(v);
    el.style.width = el.style.height = 100 / size + '%';
    const g = v === 0 ? size * size - 1 : v - 1;
    const gr = Math.floor(g / size), gc = g % size;
    el.style.backgroundImage = `url(${art})`;
    el.style.backgroundSize = `${size * 100}% ${size * 100}%`;
    el.style.backgroundPosition = `${(gc / (size - 1)) * 100}% ${(gr / (size - 1)) * 100}%`;
    if (v === 0) {
      el.setAttribute('aria-hidden', 'true');
      el.tabIndex = -1;
    } else {
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(v);
      el.append(num);
    }
    els.board.append(el);
    tileEls.set(v, el);
  }
  els.preview.style.backgroundImage = `url(${art})`;
  sizeNumbers();
}

function sizeNumbers() {
  if (!state.puzzle) return;
  const px = els.board.clientWidth / state.puzzle.start.size;
  els.board.style.setProperty('--num-size', Math.max(10, Math.min(18, px * 0.2)) + 'px');
}

function renderBoard() {
  const { board } = state.run;
  const { size, tiles } = board;
  const solved = state.run.status === 'solved';
  const movable = new Set(solved ? [] : movableIndices(board));
  tiles.forEach((v, i) => {
    const el = tileEls.get(v);
    const r = Math.floor(i / size), c = i % size;
    el.style.transform = `translate(${c * 100}%, ${r * 100}%)`;
    if (v === 0) return;
    const can = movable.has(i);
    el.classList.toggle('movable', can);
    el.tabIndex = can ? 0 : -1;
    el.setAttribute('aria-label', `Tile ${v}, row ${r + 1}, column ${c + 1}${can ? ', can move' : ''}`);
  });
  els.board.classList.toggle('solved', solved);
  els.board.classList.toggle('hide-numbers', !state.settings.showNumbers);
  if (els.board.classList.contains('instant')) {
    void els.board.offsetWidth; // apply positions before transitions come back
    els.board.classList.remove('instant');
  }
}

function renderReadout() {
  const { puzzle, run } = state;
  els.moves.textContent = String(run.path.length);
  els.time.textContent = fmtTime(run.elapsed);
  const exact = puzzle.method === 'astar_optimal';
  els.diff.innerHTML = '';
  els.diff.append(cap(puzzle.label));
  const sub = document.createElement('small');
  sub.textContent = exact ? `${puzzle.value} moves, A*-verified` : `at least ${puzzle.value} moves`;
  els.diff.append(sub);

  els.optimal.innerHTML = '';
  if (puzzle.mode === 'aurora' && run.status !== 'solved') {
    els.optimal.append(`≥ ${heuristic(run.board)}`);
    const s = document.createElement('small');
    s.textContent = 'moves left, estimate';
    els.optimal.append(s);
  } else {
    els.optimal.append(exact ? String(puzzle.value) : `≥ ${puzzle.value}`);
    const s = document.createElement('small');
    if (puzzle.mode === 'workshop' && exact && run.path.length > 0) {
      const over = run.path.length - puzzle.value;
      s.textContent = over > 0 ? `you are ${over} over` : `${-over} moves left at best`;
    } else {
      s.textContent = exact ? 'moves' : 'lower bound';
    }
    els.optimal.append(s);
  }
  renderMagic();
}

function renderMagic() {
  const balance = signedIn() ? state.profile.magic_balance : state.visitMagic;
  els.magicBalance.textContent = String(balance) + (signedIn() ? '' : ' (this visit)');
  const left = state.run ? Math.max(0, MAGIC_CAP[state.puzzle.label] - state.run.magicUsed) : 0;
  els.magicLeft.textContent = String(left);
  const off = !state.run || state.run.status === 'solved' || left === 0 || balance <= 0;
  els.hint.disabled = off;
  els.previewBtn.disabled = off;
}

function renderDetails() {
  const { puzzle, run } = state;
  els.seed.textContent = puzzle.seed === null ? 'custom' : String(puzzle.seed);
  els.start.textContent = serialize(puzzle.start);
  els.method.textContent = puzzle.method === 'astar_optimal'
    ? `A* optimal search (${puzzle.solutionPath.length} moves)`
    : 'Manhattan + linear conflict lower bound';
  els.session.textContent = run.sessionId ? `#${run.sessionId} (saved to MySQL)` : signedIn() ? 'starts on your first move' : 'this visit only';
}

function render() {
  renderBoard();
  renderReadout();
  renderDetails();
}

// ---------------------------------------------------------------- run lifecycle

let timer = null;
function startTimer() {
  state.run.startedAt = performance.now() - state.run.elapsed;
  timer = setInterval(() => {
    state.run.elapsed = performance.now() - state.run.startedAt;
    els.time.textContent = fmtTime(state.run.elapsed);
  }, 100);
}
function stopTimer() {
  clearInterval(timer);
  timer = null;
  if (state.run && state.run.startedAt !== null) state.run.elapsed = performance.now() - state.run.startedAt;
}

function newRun() {
  stopTimer();
  const start = state.puzzle.start;
  state.run = {
    board: { size: start.size, tiles: start.tiles.slice() },
    path: [], status: 'ready', startedAt: null, elapsed: 0,
    sessionId: null, sessionPromise: null, magicUsed: 0, assisted: false, h0: heuristic(start),
  };
  els.win.hidden = true;
  els.preview.hidden = true;
  buildBoard();
  render();
  sound.setComplexity(0);
}

/** Abandons the current server run, if any. The run gets no completion record. */
function abandonCurrent() {
  const run = state.run;
  if (run && run.sessionId && run.status !== 'solved') {
    api.abandonSession(run.sessionId);
    run.sessionId = null;
  }
}

async function newPuzzle() {
  const { size, difficulty, mode } = state.settings;
  abandonCurrent();
  els.newBtn.disabled = true;
  say(els.status, `Making a ${difficulty} ${size}×${size} board and measuring it…`);
  try {
    const out = await ask({ type: 'generate', options: { size, difficulty, seed: newSeed() } });
    state.puzzle = {
      start: out.board, seed: out.seed, label: out.difficulty, requested: out.requested, method: out.method,
      value: out.value, solutionPath: out.solutionPath, hit: out.hit, mode,
    };
    newRun();
    const what = out.method === 'astar_optimal' ? `${out.value} moves at best (A* checked)` : `at least ${out.value} moves`;
    say(els.status, out.hit
      ? `New ${out.difficulty} puzzle: ${what}. The timer starts on your first move.`
      : `The closest board found is ${out.difficulty} (${what}), not ${out.requested}.`);
  } catch (err) {
    say(els.status, 'Could not make a puzzle: ' + err.message, 'bad');
  } finally {
    els.newBtn.disabled = false;
  }
}

function resetRun() {
  if (!state.puzzle) return;
  abandonCurrent();
  newRun();
  say(els.status, 'Back to the starting board. Moves, timer and this run\'s magic uses are reset.');
}

/** Creates the server record on the first move (or first magic use) of a signed-in run. */
function ensureSession() {
  const run = state.run;
  if (!signedIn() || run.sessionPromise) return run.sessionPromise;
  const p = state.puzzle;
  const payload = {
    mode: p.mode, size: p.start.size, tiles: serialize(p.start), difficulty: p.label,
    measure_method: p.method, seed: p.seed ?? undefined,
  };
  if (p.method === 'astar_optimal') payload.solution_path = p.solutionPath;
  run.sessionPromise = api.startSession(payload).then((res) => {
    if (state.run !== run) return null;
    if (res.ok) {
      run.sessionId = res.data.session_id;
      markOnline(true);
      renderDetails();
      return run.sessionId;
    }
    if (res.kind !== 'rejected') markOnline(false);
    say(els.status, describeFailure(res, 'This run'), 'bad');
    return null;
  });
  return run.sessionPromise;
}

function tryTile(index) {
  const run = state.run;
  if (!run || run.status === 'solved') return;
  const res = moveTile(run.board, index);
  if (!res) {
    const v = run.board.tiles[index];
    const el = tileEls.get(v);
    el.classList.add('rejected');
    setTimeout(() => el.classList.remove('rejected'), 350);
    say(els.status, `Tile ${v} cannot move: it is not next to the empty space. Nothing changed.`, 'bad');
    return;
  }
  commit(res.board, res.dir);
}

function tryBlankMove(dir) {
  const run = state.run;
  if (!run || run.status === 'solved') return;
  const next = applyMove(run.board, dir);
  if (!next) {
    say(els.status, `No tile can move ${dirWord[dir]} from here. Nothing changed.`, 'bad');
    return;
  }
  commit(next, dir);
}

function commit(board, dir) {
  const run = state.run;
  if (run.status === 'ready') {
    run.status = 'playing';
    startTimer();
    ensureSession();
  }
  run.board = board;
  run.path.push(dir);
  document.querySelectorAll('.tile.hinted').forEach((t) => t.classList.remove('hinted'));
  sound.tick();
  sound.setComplexity(1 - heuristic(board) / Math.max(1, run.h0));
  if (els.status.classList.contains('bad')) say(els.status, '');
  if (isGoal(board)) {
    finish();
    return;
  }
  renderBoard();
  renderReadout();
}

async function finish() {
  const run = state.run;
  const p = state.puzzle;
  stopTimer();
  run.status = 'solved';
  render();
  celebrate();
  const moves = run.path.length;
  const timeMs = Math.max(Math.round(run.elapsed), moves * 20);
  const optimal = p.method === 'astar_optimal' ? p.value : null;
  const efficiency = optimal === null ? null : Math.min(1, optimal / moves);
  showWin({ moves, timeMs, optimal, efficiency, estimate: p.value });

  const local = { size: p.start.size, difficulty: p.label, mode: p.mode, moves, timeMs, efficiency, assisted: run.assisted };
  if (!signedIn()) {
    keepForVisit(local);
    say(els.status, state.online === false
      ? 'Solved. The server is unavailable, so this result stays in this visit only and is not saved.'
      : 'Solved. Sign in to record runs; this result stays in this visit only.', state.online === false ? 'bad' : '');
    winNote(state.online === false ? 'Not saved: the server is unavailable.' : 'Sign in to save your runs.');
    return;
  }
  const sessionId = await (run.sessionPromise || Promise.resolve(null));
  if (!sessionId) {
    keepForVisit(local);
    say(els.status, run.sessionPromise ? 'Solved, but this run has no server record, so it stays in this visit only.'
      : 'Solved. This run started before you signed in, so it stays in this visit only.', 'bad');
    winNote('Not saved: this run has no server record.');
    return;
  }
  say(els.status, 'Solved. Saving…');
  winNote('Saving…');
  const res = await api.completeSession(sessionId, run.path.join(''), timeMs);
  if (!res.ok) {
    if (res.kind !== 'rejected') markOnline(false);
    keepForVisit(local);
    say(els.status, describeFailure(res, 'This result'), 'bad');
    winNote('Not saved. See the message under the board.');
    return;
  }
  markOnline(true);
  const d = res.data;
  state.lastCompletedSession = d.session_id;
  state.profile.magic_balance = d.magic_balance;
  state.profile.theme_name = d.theme.theme_name;
  state.profile.theme_reason = d.theme.theme_reason;
  applyTheme();
  renderMagic();
  const parts = [`Saved as run #${d.session_id}. +${d.magic_earned} snowflake${d.magic_earned > 1 ? 's' : ''}.`];
  if (d.gifts_earned.length) parts.push('New gift: ' + d.gifts_earned.map((g) => g.name).join(', ') + '.');
  if (d.story_unlocked) parts.push(`Story chapter ${d.story_unlocked.chapter} unlocked: ${d.story_unlocked.title}.`);
  say(els.status, parts.join(' '), 'good');
  winNote(parts.join(' '));
}

// The solve moment: the finished picture, the result, and the next two choices.
const DIFF_ORDER = ['easy', 'medium', 'hard'];
const SIZE_ORDER = [3, 4, 6, 8, 10];
function nextChallenge() {
  const { label } = state.puzzle;
  const size = state.puzzle.start.size;
  const d = DIFF_ORDER.indexOf(label);
  if (d < DIFF_ORDER.length - 1) return { text: 'Harder Puzzle', size, difficulty: DIFF_ORDER[d + 1] };
  const i = SIZE_ORDER.indexOf(size);
  if (i < SIZE_ORDER.length - 1) return { text: 'Bigger Board', size: SIZE_ORDER[i + 1], difficulty: 'easy' };
  return null;
}
function showWin({ moves, timeMs, optimal, efficiency, estimate }) {
  $('winMoves').textContent = String(moves);
  $('winTime').textContent = fmtTime(timeMs);
  $('winBest').textContent = optimal === null ? `≥ ${estimate}` : String(optimal);
  $('winEff').textContent = efficiency === null ? '–' : pct(efficiency);
  els.winDetail.textContent = '';
  const next = nextChallenge();
  const nextBtn = $('winNextBtn');
  nextBtn.hidden = !next;
  if (next) nextBtn.textContent = next.text;
  els.win.hidden = false;
  // Keyboard players land on the next action instead of a board that no longer moves.
  requestAnimationFrame(() => $('winNewBtn').focus({ preventScroll: true }));
}
function winNote(text) { els.winDetail.textContent = text; }
$('winNewBtn').addEventListener('click', () => newPuzzle());
$('winNextBtn').addEventListener('click', () => {
  const next = nextChallenge();
  if (!next) return;
  els.size.value = String(next.size);
  els.difficulty.value = next.difficulty;
  state.settings = { ...state.settings, size: next.size, difficulty: next.difficulty };
  newPuzzle();
});

function keepForVisit(result) {
  state.visitResults.push(result);
  if (!signedIn() && result.efficiency !== null) applyTheme();
}

function celebrate() {
  sound.celebrate();
  const snow = els.win.querySelector('.snow');
  snow.replaceChildren();
  if (reducedMotion()) return;
  for (let i = 0; i < 40; i++) {
    const flake = document.createElement('i');
    flake.style.left = Math.random() * 100 + '%';
    flake.style.animationDuration = 1.6 + Math.random() * 1.6 + 's';
    flake.style.animationDelay = Math.random() * 0.8 + 's';
    const s = 3 + Math.random() * 5;
    flake.style.width = flake.style.height = s + 'px';
    snow.append(flake);
  }
}

// ---------------------------------------------------------------- magic

async function useMagic(kind) {
  const run = state.run;
  if (!run || run.status === 'solved') return;
  const limit = MAGIC_CAP[state.puzzle.label];
  if (run.magicUsed >= limit) {
    say(els.status, `${cap(state.puzzle.label)} allows ${limit} magic use${limit > 1 ? 's' : ''} per run.`, 'bad');
    return;
  }
  els.hint.disabled = els.previewBtn.disabled = true;
  if (signedIn()) {
    if (run.status === 'ready') { run.status = 'playing'; startTimer(); }
    const sessionId = await ensureSession();
    if (!sessionId) { renderMagic(); return; }
    const res = await api.useMagic(sessionId, kind);
    if (!res.ok) {
      say(els.status, res.kind === 'rejected' ? res.message : describeFailure(res, 'The magic spend'), 'bad');
      renderMagic();
      return;
    }
    state.profile.magic_balance = res.data.magic_balance;
    run.magicUsed = limit - res.data.magic_left;
  } else {
    if (state.visitMagic <= 0) { say(els.status, 'No snowflakes left this visit.', 'bad'); return; }
    state.visitMagic--;
    run.magicUsed++;
  }
  run.assisted = true;
  renderMagic();
  if (kind === 'preview') showPreview(); else showHint();
}

async function showHint() {
  const run = state.run;
  const last = run.path[run.path.length - 1];
  const advice = await ask({ type: 'hint', board: run.board, avoid: last ? OPPOSITE[last] : null });
  if (!advice || state.run !== run) return;
  const index = blankNeighbour(run.board, advice.dir);
  const v = run.board.tiles[index];
  tileEls.get(v).classList.add('hinted');
  tileEls.get(v).focus();
  say(els.status, advice.exact
    ? `Hint: move tile ${v} ${dirWord[advice.dir]}. A* says ${advice.remaining} moves remain from here.`
    : `Hint: move tile ${v} ${dirWord[advice.dir]}. This is a heuristic estimate; the board is too big for an exact search.`);
}

function showPreview() {
  els.preview.hidden = false;
  say(els.status, 'Previewing the finished picture for 3 seconds.');
  setTimeout(() => { els.preview.hidden = true; }, PREVIEW_MS);
}

// ---------------------------------------------------------------- input

let swipeStart = null;
let swallowClick = false;
els.board.addEventListener('pointerdown', (e) => { swipeStart = { x: e.clientX, y: e.clientY }; });
els.board.addEventListener('pointerup', (e) => {
  if (!swipeStart) return;
  const dx = e.clientX - swipeStart.x, dy = e.clientY - swipeStart.y;
  swipeStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  swallowClick = true;
  // Swiping right moves a tile right, so the blank travels left.
  if (Math.abs(dx) > Math.abs(dy)) tryBlankMove(dx > 0 ? 'L' : 'R');
  else tryBlankMove(dy > 0 ? 'U' : 'D');
});
els.board.addEventListener('click', (e) => {
  if (swallowClick) { swallowClick = false; return; }
  const tile = e.target.closest('.tile');
  if (!tile || tile.classList.contains('blank')) return;
  tryTile(state.run.board.tiles.indexOf(Number(tile.dataset.value)));
});

const KEY_TO_BLANK = { ArrowUp: 'D', ArrowDown: 'U', ArrowLeft: 'R', ArrowRight: 'L' };
document.addEventListener('keydown', (e) => {
  const dir = KEY_TO_BLANK[e.key];
  if (!dir || currentTab() !== 'play') return;
  const t = document.activeElement;
  const onBoard = els.board.contains(t);
  if (!onBoard && t !== document.body) return; // leave arrows alone in selects and fields
  e.preventDefault();
  tryBlankMove(dir);
  if (onBoard) {
    const moved = state.run.board.tiles[blankNeighbour(state.run.board, OPPOSITE[dir])];
    const el = moved !== undefined && tileEls.get(moved);
    if (el && el.tabIndex === 0) el.focus();
  }
});

// Reset and New Puzzle throw away a run in progress, so the first press asks and the second acts.
function confirmDiscard(btn, confirmText, action) {
  const run = state.run;
  const inProgress = run && run.status === 'playing' && run.path.length > 0;
  if (!inProgress || btn.dataset.armed === '1') {
    disarm(btn);
    action();
    return;
  }
  btn.dataset.armed = '1';
  btn.dataset.label = btn.textContent;
  btn.textContent = confirmText;
  say(els.status, `Press “${confirmText}” to discard this run (${run.path.length} move${run.path.length === 1 ? '' : 's'}). It is recorded as abandoned, not completed.`);
  btn._disarm = setTimeout(() => disarm(btn), 4000);
}
function disarm(btn) {
  clearTimeout(btn._disarm);
  if (btn.dataset.armed === '1') btn.textContent = btn.dataset.label;
  btn.dataset.armed = '';
}
$('setupForm').addEventListener('submit', (e) => { e.preventDefault(); confirmDiscard(els.newBtn, 'Discard and Start New', newPuzzle); });
els.reset.addEventListener('click', () => confirmDiscard(els.reset, 'Discard and Reset', resetRun));
els.hint.addEventListener('click', () => useMagic('hint'));
els.previewBtn.addEventListener('click', () => useMagic('preview'));
els.numbers.addEventListener('change', () => { state.settings.showNumbers = els.numbers.checked; renderBoard(); });

els.mode.addEventListener('change', () => {
  state.settings.mode = els.mode.value;
  els.modeNote.textContent = MODES[els.mode.value].note;
  state.settings.showNumbers = els.numbers.checked = MODES[els.mode.value].numbers;
  if (state.run && state.run.status === 'ready') {
    state.puzzle.mode = els.mode.value;
    buildBoard();
    render();
  } else {
    renderBoard();
    say(els.status, 'The new mode applies to your next puzzle.');
  }
});
for (const sel of [els.size, els.difficulty]) {
  sel.addEventListener('change', () => {
    state.settings.size = Number(els.size.value);
    state.settings.difficulty = els.difficulty.value;
    if (!state.run || state.run.status !== 'playing') newPuzzle();
    else say(els.status, 'The new size and difficulty apply when you press New Puzzle.');
  });
}

els.soundBtn.addEventListener('click', () => {
  if (sound.on) sound.stop(); else sound.start();
  els.soundBtn.textContent = sound.on ? 'Stop Sound' : 'Start Sound';
  els.soundBtn.setAttribute('aria-pressed', String(sound.on));
  if (sound.on && state.run) sound.setComplexity(1 - heuristic(state.run.board) / Math.max(1, state.run.h0));
});

window.addEventListener('resize', sizeNumbers);
window.addEventListener('pagehide', () => {
  const run = state.run;
  if (run && run.sessionId && run.status === 'playing') api.beaconAbandon(run.sessionId);
});

// ---------------------------------------------------------------- theme and motion

function reducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches || (state.prefs && state.prefs.reduce_motion);
}

// The browser bar matches the header, which wears the current mode's colours.
function syncThemeColor() {
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--s-bg').trim();
}

function applyTheme() {
  const mode = state.prefs ? state.prefs.theme_mode : 'auto';
  let earned = 'time', why = '';
  if (signedIn()) {
    earned = state.profile.theme_name;
    why = state.profile.theme_reason || '';
  } else {
    const t = performanceTheme(state.visitResults.filter((r) => r.efficiency !== null).map((r) => r.efficiency));
    earned = t.earned;
    why = t.reason;
  }
  const theme = resolveTheme({ mode, earned, hour: new Date().getHours() });
  document.documentElement.dataset.theme = theme.name;
  document.documentElement.dataset.motion = state.prefs && state.prefs.reduce_motion ? 'reduce' : '';
  syncThemeColor();
  els.themeNote.textContent = `${cap(theme.name)} theme`;
  els.themeNote.title = theme.name === 'aurora' ? why : theme.reason;
}
setInterval(applyTheme, 60000); // crosses 06:00 / 18:00 without a reload

// ---------------------------------------------------------------- connection

function markOnline(ok) {
  state.online = ok;
  els.banner.hidden = ok;
  if (!ok) {
    els.banner.replaceChildren(
      'The server is unavailable. You can keep playing, but results stay in this visit only and are not saved. ',
    );
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn-quiet';
    retry.textContent = 'Try Again';
    retry.addEventListener('click', connect);
    els.banner.append(retry);
  }
  els.connNote.textContent = !ok ? 'Visit only: server unavailable'
    : signedIn() ? `Saving to MySQL as ${state.user.username}` : 'Visit only until you sign in';
  if (simulation) els.connNote.textContent += ` · simulating ${simulation}`;
}

function setAccount(data) {
  setCsrf(data.csrf);
  state.user = data.user;
  state.profile = data.profile || null;
  state.prefs = data.preferences || null;
  if (state.prefs) {
    els.numbers.checked = state.settings.showNumbers = state.prefs.show_numbers;
  }
  applyTheme();
  renderAccount();
  if (state.run) { renderMagic(); renderDetails(); renderBoard(); }
}

async function connect() {
  const res = await api.me();
  if (res.ok) {
    setAccount(res.data);
    markOnline(true);
  } else {
    markOnline(false);
  }
  return res.ok;
}

// ---------------------------------------------------------------- tabs

function currentTab() {
  const t = location.hash.slice(1);
  return ['play', 'lab', 'stats', 'story', 'account'].includes(t) ? t : 'play';
}
function showTab() {
  const tab = currentTab();
  document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  document.querySelectorAll('[data-tab]').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (tab === 'stats') loadStats();
  if (tab === 'story') loadStory();
  if (tab === 'account') { renderAccount(); loadGifts(); }
  if (tab === 'play') sizeNumbers();
}
window.addEventListener('hashchange', () => { showTab(); window.scrollTo(0, 0); });

// ---------------------------------------------------------------- solver lab

const lab = {
  board: $('labBoard'), size: $('labSize'), budget: $('labBudget'), depth: $('labDepth'),
  error: $('labBoardError'), status: $('labStatus'), rows: $('labRows'), chart: $('labChart'), path: $('labPath'),
};

function readLabBoard() {
  const size = Number(lab.size.value);
  const board = parseTiles(lab.board.value, size);
  let problem = '';
  if (!board) problem = `Enter every number from 0 to ${size * size - 1} exactly once, separated by commas.`;
  else if (!isSolvable(board)) problem = 'This board cannot be solved: its tile parity is odd. Swap any two tiles to fix it.';
  lab.board.setAttribute('aria-invalid', problem ? 'true' : 'false');
  lab.error.hidden = !problem;
  lab.error.textContent = problem;
  return problem ? null : board;
}

// The lab's board and size live in the address (?board=…&size=…), so a comparison can be linked and reloaded.
function syncLabUrl() {
  const q = new URLSearchParams(location.search);
  q.set('board', lab.board.value.replace(/\s+/g, ''));
  q.set('size', lab.size.value);
  history.replaceState(null, '', `?${q}${location.hash}`);
}
function readLabUrl() {
  const q = new URLSearchParams(location.search);
  const size = q.get('size');
  if (q.get('board') && (size === '3' || size === '4')) { lab.board.value = q.get('board'); lab.size.value = size; }
}

function readLabNumber(input, min, max) {
  const v = Number(input.value);
  const ok = Number.isInteger(v) && v >= min && v <= max;
  input.setAttribute('aria-invalid', ok ? 'false' : 'true');
  if (!ok) say(lab.status, `${input.labels[0].textContent} must be a whole number from ${min} to ${max}.`, 'bad');
  return ok ? v : null;
}

async function runSearches(algorithms) {
  if (state.lab.running) return;
  const board = readLabBoard();
  const budget = readLabNumber(lab.budget, 1, 2000000);
  const depthLimit = readLabNumber(lab.depth, 1, 200);
  if (!board || budget === null || depthLimit === null) return;
  const key = serialize(board);
  if (key !== state.lab.key) { state.lab.key = key; state.lab.results = []; }
  syncLabUrl();

  state.lab.running = true;
  document.querySelectorAll('#labForm button').forEach((b) => { b.disabled = true; });
  try {
    for (const algorithm of algorithms) {
      say(lab.status, `Running ${algorithm.toUpperCase()}…`);
      const result = await ask({ type: 'solve', algorithm, board, budget, depthLimit }, (p) => {
        say(lab.status, `Running ${algorithm.toUpperCase()}: ${p.expanded.toLocaleString()} nodes expanded`);
        sound.solverPulse(p.expanded, p.frontier);
      });
      if (result.status === 'cutoff') sound.cutoff(); else sound.tick();
      const entry = { result, saved: signedIn() ? 'Saving…' : 'Visit only (sign in to save)' };
      state.lab.results.push(entry);
      renderLab();
      if (signedIn()) {
        const res = await api.saveSolverRun({
          size: board.size, tiles: key, algorithm, budget, depth_limit: algorithm === 'dfs' ? depthLimit : undefined,
          status: result.status, expanded: result.expanded, max_frontier: result.maxFrontier, time_ms: result.timeMs,
          solution_path: result.status === 'solved' ? result.path : null,
        });
        entry.saved = res.ok ? `Run #${res.data.run_id}` : describeFailure(res, 'Run');
        if (!res.ok && res.kind !== 'rejected') markOnline(false);
        renderLab();
      }
    }
    const last = state.lab.results.slice(-algorithms.length);
    const cut = last.filter((e) => e.result.status === 'cutoff').length;
    say(lab.status, cut ? `${cut} search${cut > 1 ? 'es' : ''} hit the budget. A cutoff records no solution and no win.` : 'Done.');
  } catch (err) {
    say(lab.status, 'The search failed: ' + err.message, 'bad');
  } finally {
    state.lab.running = false;
    document.querySelectorAll('#labForm button').forEach((b) => { b.disabled = false; });
  }
}

function renderLab() {
  const results = state.lab.results;
  lab.rows.replaceChildren();
  if (!results.length) {
    lab.rows.innerHTML = '<tr><td colspan="7" class="muted">No runs yet.</td></tr>';
  }
  for (const { result: r, saved } of results) {
    const tr = document.createElement('tr');
    const cells = [
      r.algorithm === 'astar' ? 'A*' : r.algorithm.toUpperCase(),
      null,
      r.expanded.toLocaleString(), r.maxFrontier.toLocaleString(), r.timeMs.toFixed(2),
      r.length === null ? '–' : String(r.length), saved,
    ];
    cells.forEach((text, i) => {
      const td = document.createElement('td');
      if (i === 1) {
        const tag = document.createElement('span');
        tag.className = 'tag ' + (r.status === 'solved' ? 'ok' : 'cut');
        tag.textContent = r.status === 'solved' ? 'Solved' : `Cutoff at ${r.budget.toLocaleString()}`;
        td.append(tag);
      } else {
        td.textContent = text;
      }
      if (i >= 2 && i <= 5) td.className = 'num';
      tr.append(td);
    });
    lab.rows.append(tr);
  }
  drawLabChart(results.slice(-6).map((e) => e.result));
  lab.path.textContent = results.filter((e) => e.result.status === 'solved').slice(-3)
    .map((e) => `${e.result.algorithm === 'astar' ? 'A*' : e.result.algorithm.toUpperCase()} path (${e.result.length}): ${e.result.path || '(already solved)'}`)
    .join(' · ');
}

function drawLabChart(results) {
  const svg = lab.chart;
  svg.replaceChildren();
  if (!results.length) { svg.setAttribute('aria-label', 'No runs yet'); return; }
  const NS = 'http://www.w3.org/2000/svg';
  // Leave room on the right for the longest value label, e.g. "200,000 (cutoff)".
  const rowH = 26, left = 44, width = 320;
  svg.setAttribute('viewBox', `0 0 520 ${results.length * rowH + 10}`);
  const maxLog = Math.max(...results.map((r) => Math.log10(Math.max(1, r.expanded) + 1)), 1);
  results.forEach((r, i) => {
    const y = i * rowH + 4;
    const label = document.createElementNS(NS, 'text');
    label.setAttribute('x', '0'); label.setAttribute('y', String(y + 14));
    label.textContent = r.algorithm === 'astar' ? 'A*' : r.algorithm.toUpperCase();
    const bar = document.createElementNS(NS, 'rect');
    const w = Math.max(2, (Math.log10(r.expanded + 1) / maxLog) * width);
    bar.setAttribute('x', String(left)); bar.setAttribute('y', String(y));
    bar.setAttribute('width', String(w)); bar.setAttribute('height', '18'); bar.setAttribute('rx', '3');
    bar.setAttribute('class', 'bar' + (r.status === 'cutoff' ? ' cut' : ''));
    const val = document.createElementNS(NS, 'text');
    val.setAttribute('x', String(left + w + 6)); val.setAttribute('y', String(y + 14));
    val.textContent = r.expanded.toLocaleString() + (r.status === 'cutoff' ? ' (cutoff)' : '');
    svg.append(label, bar, val);
  });
  svg.setAttribute('aria-label', results.map((r) => `${r.algorithm}: ${r.expanded} nodes, ${r.status}`).join('; '));
}

$('labForm').addEventListener('submit', (e) => { e.preventDefault(); runSearches(['bfs', 'dfs', 'astar']); });
document.querySelectorAll('[data-algo]').forEach((b) => b.addEventListener('click', () => runSearches([b.dataset.algo])));
$('anchorBtn').addEventListener('click', () => {
  lab.size.value = String(RECORDED_BOARD.size);
  lab.board.value = RECORDED_BOARD.tiles;
  lab.budget.value = '200000';
  readLabBoard();
  say(lab.status, 'Loaded the recorded board (seed 2026): optimal solution 19 moves.');
});
$('lowBudgetBtn').addEventListener('click', () => {
  lab.budget.value = '50';
  say(lab.status, 'Budget set to 50 nodes. Run the searches to see a cutoff.');
});
$('toLabBtn').addEventListener('click', () => {
  const start = state.puzzle.start;
  if (start.size > 4) {
    say(els.status, 'The solver lab runs on 3×3 and 4×4 boards. Exhaustive search on larger boards is out of reach.', 'bad');
    return;
  }
  lab.size.value = String(start.size);
  lab.board.value = serialize(start);
  location.hash = 'lab';
});

// ---------------------------------------------------------------- stats

function fill(tbody, rows, cols, empty) {
  tbody.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = cols; td.className = 'muted'; td.textContent = empty;
    tr.append(td); tbody.append(tr);
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    row.forEach((cell, i) => {
      const td = document.createElement('td');
      td.textContent = cell;
      if (typeof cell === 'number' || /^[\d.,%–≥ s]+$/.test(String(cell)) && i > 0) td.className = 'num';
      tr.append(td);
    });
    tbody.append(tr);
  }
}

const num = (x, d = 0) => (x === null || x === undefined ? '–' : Number(x).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));

let lbTouched = false;
async function loadStats() {
  if (!lbTouched && state.puzzle) {
    $('lbSize').value = String(state.puzzle.start.size);
    $('lbDifficulty').value = state.puzzle.label;
  }
  loadLeaderboard();
  const res = await api.analytics();
  const player = $('playerStats');
  if (!res.ok) {
    if (res.kind !== 'rejected') markOnline(false);
    player.replaceChildren(document.createTextNode(describeLoad(res, 'Stats')));
    renderVisitOnly(player);
    return;
  }
  markOnline(true);
  const d = res.data;
  fill($('algoRows'), d.algorithms.map((a) => [`${a.size}×${a.size}`, a.algorithm === 'astar' ? 'A*' : a.algorithm.toUpperCase(),
    num(a.runs), num(a.solved), num(a.cutoffs), num(a.mean_expanded), num(a.mean_time_ms, 2), num(a.mean_length, 1)]), 8, 'No solver runs stored yet.');
  fill($('systemRows'), d.system.map((s) => [s.event_type, num(s.events), num(s.mean_ms, 1), num(s.max_ms, 1)]), 4, 'No events yet.');
  const pop = $('popularList');
  pop.replaceChildren();
  d.puzzles.forEach((p) => {
    const li = document.createElement('li');
    li.textContent = `Board #${p.id}: ${p.size}×${p.size} ${p.difficulty}, ${p.measure_method === 'astar_optimal' ? p.difficulty_value + ' moves optimal' : 'at least ' + p.difficulty_value + ' moves'}, played ${p.times_played} time${p.times_played === 1 ? '' : 's'}`;
    pop.append(li);
  });
  if (!d.puzzles.length) pop.innerHTML = '<li class="muted">No boards stored yet.</li>';

  player.replaceChildren();
  if (!d.player) {
    player.innerHTML = '<p class="muted">Sign in to see your recorded runs.</p>';
  } else {
    const by = Object.fromEntries(d.player.by_status.map((s) => [s.status, s.runs]));
    const dl = document.createElement('dl');
    dl.className = 'mini-stats';
    for (const [label, value] of [['Completed', by.completed || 0], ['Abandoned', by.abandoned || 0], ['Active', by.active || 0]]) {
      const div = document.createElement('div');
      div.innerHTML = '<dt></dt><dd></dd>';
      div.firstChild.textContent = label; div.lastChild.textContent = String(value);
      dl.append(div);
    }
    player.append(dl);
    const table = document.createElement('div');
    table.className = 'table-scroll';
    table.innerHTML = '<table class="data"><thead><tr><th scope="col">Board</th><th scope="col">Difficulty</th><th scope="col" class="num">Runs (n)</th><th scope="col" class="num">Mean moves</th><th scope="col" class="num">Mean time</th><th scope="col" class="num">Mean efficiency</th><th scope="col" class="num">Assisted</th></tr></thead><tbody></tbody></table>';
    fill(table.querySelector('tbody'), d.player.by_size.map((r) => [`${r.size}×${r.size}`, r.difficulty, num(r.runs), num(r.mean_moves, 1),
      fmtTime(r.mean_time_ms), pct(r.mean_efficiency), num(r.assisted_runs)]), 7, 'No completed runs yet.');
    player.append(table);
    drawEffChart(d.player.recent.filter((r) => r.efficiency !== null));
  }
  renderVisitOnly(player);
}

function renderVisitOnly(container) {
  if (!state.visitResults.length) return;
  const p = document.createElement('p');
  p.className = 'small muted';
  p.textContent = `Not saved, this visit only: ${state.visitResults.length} solved run${state.visitResults.length > 1 ? 's' : ''} (` +
    state.visitResults.map((r) => `${r.size}×${r.size} ${r.moves} moves`).join(', ') + ').';
  container.append(p);
}

function drawEffChart(rows) {
  const svg = $('effChart');
  svg.replaceChildren();
  if (!rows.length) { svg.setAttribute('aria-label', 'No verified runs yet'); return; }
  const NS = 'http://www.w3.org/2000/svg';
  // left leaves room for the "100%" label in the number font.
  const W = 520, H = 140, pad = 20, left = 48, step = rows.length > 1 ? (W - left - pad) / (rows.length - 1) : 0;
  const y = (e) => H - pad - e * (H - pad * 2);
  const axis = document.createElementNS(NS, 'path');
  axis.setAttribute('d', `M${left} ${y(0)} H${W - pad} M${left} ${y(1)} H${W - pad}`);
  axis.setAttribute('class', 'axis');
  svg.append(axis);
  for (const [v, t] of [[1, '100%'], [0, '0%']]) {
    const label = document.createElementNS(NS, 'text');
    label.setAttribute('x', '0'); label.setAttribute('y', String(y(v) + 4)); label.textContent = t;
    svg.append(label);
  }
  const pts = rows.map((r, i) => [left + i * step, y(r.efficiency)]);
  const line = document.createElementNS(NS, 'path');
  line.setAttribute('d', 'M' + pts.map((p) => p.join(' ')).join(' L'));
  line.setAttribute('class', 'line');
  svg.append(line);
  pts.forEach(([cx, cy]) => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', String(cx)); c.setAttribute('cy', String(cy)); c.setAttribute('r', '4'); c.setAttribute('class', 'dot');
    svg.append(c);
  });
  svg.setAttribute('aria-label', 'Efficiency by run: ' + rows.map((r) => pct(r.efficiency)).join(', '));
}

async function loadLeaderboard() {
  const res = await api.leaderboard(Number($('lbSize').value), $('lbDifficulty').value, $('lbAssisted').checked);
  if (!res.ok) {
    fill($('lbRows'), [], 6, describeLoad(res, 'The leaderboard'));
    return;
  }
  fill($('lbRows'), res.data.rows.map((r, i) => [String(i + 1), r.username, MODES[r.mode].name, num(r.moves), fmtTime(r.time_ms), pct(r.efficiency)]),
    6, 'No completed runs for this board size and difficulty yet.');
}
$('boardFilters').addEventListener('change', () => { lbTouched = true; loadLeaderboard(); });

// ---------------------------------------------------------------- story

let storyLevel = 0;
async function loadStory() {
  const list = $('chapterList');
  const res = await api.story();
  if (!res.ok) {
    list.replaceChildren();
    say($('storyStatus'), describeLoad(res, 'The story'), 'bad');
    return;
  }
  storyLevel = res.data.level;
  list.replaceChildren();
  for (const ch of res.data.chapters) {
    const li = document.createElement('li');
    const isNext = !ch.unlocked && ch.chapter === storyLevel + 1;
    li.className = ch.unlocked ? 'unlocked' : isNext ? 'next' : 'locked';
    const num = document.createElement('span');
    num.className = 'ch-num';
    num.setAttribute('aria-hidden', 'true');
    num.textContent = String(ch.chapter).padStart(2, '0');
    const label = document.createElement('p');
    label.className = 'ch-label';
    label.textContent = `Chapter ${ch.chapter} · ` + (ch.unlocked ? 'Unlocked' : isNext ? 'Next' : 'Locked');
    const h = document.createElement('h3');
    h.textContent = ch.unlocked || isNext ? ch.title : 'Locked Chapter';
    li.append(num, label, h);
    if (ch.unlocked) {
      const p = document.createElement('p');
      p.textContent = ch.body;
      li.append(p);
    } else {
      const r = ch.requirement;
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = `Unlock: solve a ${r.min_size}×${r.min_size} board or larger at ${r.difficulty === 'hard' ? 'hard' : r.difficulty + ' or harder'}` +
        (r.mode ? ` in ${MODES[r.mode].name}` : '') + (r.unassisted ? ' without magic' : '') + '.';
      li.append(p);
      if (ch.chapter === storyLevel + 1) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn';
        b.textContent = 'Set Up This Puzzle';
        b.addEventListener('click', () => {
          if (r.mode) els.mode.value = r.mode;
          els.size.value = String(r.min_size);
          els.difficulty.value = r.difficulty;
          state.settings = { ...state.settings, mode: els.mode.value, size: r.min_size, difficulty: r.difficulty };
          els.modeNote.textContent = MODES[state.settings.mode].note;
          location.hash = 'play';
          newPuzzle();
        });
        li.append(b);
      }
    }
    list.append(li);
  }
  say($('storyStatus'), res.data.signed_in ? `You have unlocked ${storyLevel} of ${res.data.chapters.length} chapters.` : 'Sign in to unlock chapters and keep your place.');
}

$('requestChapterBtn').addEventListener('click', async () => {
  const out = $('storyStatus');
  if (!signedIn()) { say(out, 'Sign in first.', 'bad'); return; }
  let sessionId = state.lastCompletedSession;
  if (!sessionId) {
    const mine = await api.mySessions();
    const any = mine.ok && mine.data.sessions.find((x) => x.status === 'completed');
    sessionId = any ? any.id : null;
  }
  if (!sessionId) { say(out, 'You have no completed run yet.', 'bad'); return; }
  const res = await api.unlockChapter(storyLevel + 1, sessionId);
  if (res.ok) { await loadStory(); say(out, `Chapter ${res.data.chapter} unlocked.`, 'good'); }
  else say(out, res.kind === 'rejected' ? `${res.message} Your progress is unchanged.` : describeFailure(res, 'The request'), 'bad');
});

// ---------------------------------------------------------------- account

function renderAccount() {
  $('signedOut').hidden = signedIn();
  $('signedIn').hidden = !signedIn();
  $('accountLede').textContent = signedIn()
    ? `Signed in as ${state.user.username}. ${state.profile.magic_balance} magic snowflakes.`
    : 'Sign in to record runs, earn gifts and keep your story place.';
  if (signedIn() && state.prefs) {
    $('prefTheme').value = state.prefs.theme_mode;
    $('prefMode').value = state.prefs.default_mode;
    $('prefSize').value = String(state.prefs.default_size);
    $('prefNumbers').checked = state.prefs.show_numbers;
    $('prefMotion').checked = state.prefs.reduce_motion;
  }
}

function checkCredentials(form, errEl) {
  const user = form.username, pass = form.password;
  let msg = '';
  if (!/^[A-Za-z0-9_]{3,24}$/.test(user.value)) msg = 'Username must be 3 to 24 letters, numbers or underscores.';
  else if (pass.value.length < 8 || pass.value.length > 72) msg = 'Password must be 8 to 72 characters.';
  user.setAttribute('aria-invalid', String(msg.startsWith('Username')));
  pass.setAttribute('aria-invalid', String(msg.startsWith('Password')));
  errEl.hidden = !msg;
  errEl.textContent = msg;
  if (msg) (msg.startsWith('Username') ? user : pass).focus();
  return !msg;
}

async function submitCredentials(e, action) {
  e.preventDefault();
  const form = e.currentTarget;
  const errEl = action === 'login' ? $('loginError') : $('registerError');
  if (!checkCredentials(form, errEl)) return;
  const btn = form.querySelector('button[type="submit"]');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = action === 'login' ? 'Signing In…' : 'Creating Account…';
  const res = await api[action](form.username.value, form.password.value);
  btn.disabled = false;
  btn.textContent = label;
  if (!res.ok) {
    errEl.hidden = false;
    errEl.textContent = res.kind === 'rejected' ? res.message : describeFailure(res, 'Your request').replace(' It stays in this visit only.', '');
    return;
  }
  form.reset();
  setAccount(res.data);
  markOnline(true);
  const p = state.prefs;
  els.mode.value = p.default_mode;
  els.size.value = String(p.default_size);
  state.settings = { ...state.settings, mode: p.default_mode, size: p.default_size };
  els.modeNote.textContent = MODES[p.default_mode].note;
  loadGifts();
  if (!state.run || state.run.status !== 'playing') newPuzzle();
}
$('loginForm').addEventListener('submit', (e) => submitCredentials(e, 'login'));
$('registerForm').addEventListener('submit', (e) => submitCredentials(e, 'register'));

$('logoutBtn').addEventListener('click', async () => {
  abandonCurrent();
  const res = await api.logout();
  if (res.ok) {
    setAccount({ ...res.data, user: null });
    markOnline(true);
    if (state.run) newRun();
  }
});

$('prefsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const prefs = {
    theme_mode: $('prefTheme').value,
    show_numbers: $('prefNumbers').checked,
    reduce_motion: $('prefMotion').checked,
    default_mode: $('prefMode').value,
    default_size: Number($('prefSize').value),
  };
  const btn = e.currentTarget.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  const res = await api.savePreferences(prefs);
  btn.disabled = false;
  btn.textContent = 'Save Preferences';
  if (!res.ok) { say($('prefsStatus'), describeFailure(res, 'Your preferences'), 'bad'); return; }
  state.prefs = res.data;
  els.numbers.checked = state.settings.showNumbers = res.data.show_numbers;
  applyTheme();
  if (state.run) renderBoard();
  say($('prefsStatus'), 'Saved. They load again next time you sign in.', 'good');
});

const GIFT_ICON = '<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 9h18v4H3zM4 13h16v8H4z"/><path fill="var(--bg)" d="M11 9h2v12h-2z"/><path fill="none" stroke="currentColor" stroke-width="2" d="M12 9c-2-4-6-4-6-1.5S10 9 12 9c2 0 6-.5 6-1.5S14 5 12 9z"/></svg>';
async function loadGifts() {
  const list = $('giftList');
  const res = await api.gifts();
  list.replaceChildren();
  if (!res.ok) { list.innerHTML = '<li class="muted">Gifts could not load.</li>'; return; }
  for (const g of res.data.gifts) {
    const li = document.createElement('li');
    li.className = g.earned ? '' : 'locked';
    li.innerHTML = GIFT_ICON + '<strong></strong><span></span>';
    li.querySelector('strong').textContent = g.name + (g.earned ? '' : ' · not yet');
    li.querySelector('span').textContent = g.description + (g.earned ? ` Earned ${fmtDate(g.earned_at)}.` : '');
    list.append(li);
  }
}

// ---------------------------------------------------------------- start

new ResizeObserver(sizeNumbers).observe(els.board);
els.modeNote.textContent = MODES[state.settings.mode].note;
applyTheme();
readLabUrl();
showTab();
renderLab();
connect().then(() => newPuzzle());

// Exposed for the browser console during the demo (read-only snapshot).
window.elfState = () => JSON.parse(JSON.stringify({ run: state.run, puzzle: state.puzzle, user: state.user, profile: state.profile }));
// Kept so the solved board can be inspected or reproduced from the console.
window.elfGoal = goal;
window.elfCheck = { isPermutation, isSolvable, difficultyLabel };
