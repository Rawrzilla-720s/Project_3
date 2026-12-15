# Development journal

Dated entries: decisions, failed approaches, bugs and fixes. The sections marked **TEAM** must be written by the team in your own words; the rubric scores reflection tied to your own evidence.

## 2026-12-14 · 1 · Scope and architecture

- Version: **Elf AI Workshop**. Track: undergraduate (4 features).
- State owner: the `state` object in `js/app.js`. Rules are pure functions in `js/puzzle.js` so the page, the Web Worker and the Node tests share one implementation.
- Invariant: a board is a permutation of `0..n²-1` with one blank and is solvable (`assertBoard`). Only legal moves produce new boards.
- The server never trusts the client: it re-checks parity, replays every submitted move list from the stored starting board, recomputes the move count, and checks claimed optimal paths against the admissible heuristic.
- Server runs start on the first move, not on page load, so page views do not create empty runs.

## 2026-12-14 · 2 · Generator retries (failed approach, then fix)

- First version: walk until the heuristic enters the band, then measure with A*; on a miss, start over.
- Measured problem: on 3×3 medium, seed 12345 needed **30 attempts** before a board landed in the band (the heuristic band and the exact band disagree near the edges).
- Fix: when a board measures too easy, keep walking two steered steps and re-measure (up to 8 times) instead of restarting.
- Result: over 40 seeds per size and difficulty on 3×3 and 4×4, **0 misses**, at most 2 attempts.

## 2026-12-14 · 3 · Bug: analytics query and a false "database unavailable"

- Symptom: `api_test.php` "Analytics returns algorithm, player and system sections" **failed**; the response was an error saying the database was unavailable, although every other endpoint worked.
- Root cause: the query grouped `solver_runs` by `size`, a column that table does not have (size belongs to the puzzle). The global exception handler turned *every* `PDOException` into a 503 "database unavailable" message, which hid the real cause and told the user something false.
- Fix: join `puzzles` for the size; connection failures stay 503 (handled where the connection opens), while failed queries now return 500 "A database query failed".
- Regression check: the same test now **passes** (56 of 56).

## 2026-12-14 · 4 · Bug: hidden panels still showed

- Symptom: while signed out, the Account tab showed the Preferences form and gift list.
- Root cause: `.account-grid { display: grid }` overrides the browser's default style for the `hidden` attribute.
- Fix: `[hidden] { display: none !important; }`. Checked in the browser: `getComputedStyle(#signedIn).display` became `none`.

## 2026-12-14 · 5 · Bug: new boards flew in from the corner

- Symptom: right after a new puzzle, tiles slid in from the top-left corner (caught in a screenshot mid-animation).
- Root cause: new tiles start at `translate(0, 0)` and the move transition animated them to their real places.
- Fix: build new boards with transitions off (`.board.instant`), force layout, then turn transitions back on so only real moves animate. Checked: 60 ms after a new board, tile 5 was already at its final position.

## 2026-12-14 · 6 · Honest analytics

- The first Stats table averaged cutoff runs into "mean expanded", so A*'s mean read 99 nodes (one solve at 147 and one cutoff at 50).
- Changed: means now cover solved runs only; cutoffs have their own column, and the page says so.

## 2026-12-14 · 7 · Verified in the browser (local preview, SQLite)

- Registration rejected `pip tester` (space) on the client; a valid name registered with 3 snowflakes.
- Clicking a non-adjacent tile: "Tile 2 cannot move… Nothing changed", 0 moves, timer not started.
- A real arrow-key press moved a tile and started the timer; finishing the A* path saved run #1 with efficiency 100%, +2 snowflakes, three gifts and story chapter 1.
- Solver lab on the recorded board: BFS 21,624 nodes / 19 moves, DFS 67,028 nodes / 37 moves, A* 147 nodes / 19 moves; budget 50 gave three cutoffs, saved without solutions.
- `?simulate=db-down`: banner and "Visit only" footer; removing it restored the signed-in account and the stored balance.
- 10×10 at 390px: 100 tiles, no horizontal overflow.

---

## TEAM: entries to add before submitting

- Sprint plan vs what actually happened (Q7).
- Who built and reviewed which part, with commit or PR links (Q8, Q9, H7).
- First Codd deployment: what broke, and how you fixed it.
- Your reflection: one measured improvement, one unresolved limitation, one next step.
