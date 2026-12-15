# Elf AI Workshop: a winter Fifteen Puzzle

CSC 4370 Project 3, Winter 2026. **Version 03: The Elf AI Workshop (algorithm mastery).** Undergraduate track (4 custom features).

A sliding-tile puzzle on 3×3, 4×4, 6×6, 8×8 and 10×10 boards with three illustrated modes. BFS, DFS and A* solvers run side by side in a solver lab, every board is generated at a *measured* difficulty, and runs, solver results, gifts, story progress and preferences are stored in MySQL on Codd through a PHP JSON API.

| Link | |
|---|---|
| Codd application | `https://codd.cs.gsu.edu/~YOUR_CODD_USER/PATH/` *(fill in after deploying)* |
| GitHub repository | https://github.com/Rawrzilla-720s/Project_3 |
| Team video | *(fill in: YouTube unlisted or Drive "anyone with the link")* |

Team: *(names, course level, what each person built)*. See [docs/EVIDENCE.md](docs/EVIDENCE.md) for who implemented what and [docs/QA_INDEX.md](docs/QA_INDEX.md) for the presentation answer index.

---

## What is implemented

**Puzzle core**
- Legal adjacent moves only. Tiles move by click or tap, swipe, or arrow keys; a rejected move changes nothing (`js/puzzle.js`, `moveTile` / `applyMove`).
- Boards are made only from legal moves, so they are always solvable; the parity rule (`isSolvable`) is also checked in the browser and on the server.
- Sizes 3, 4, 6, 8, 10. The timer starts on the first move and stops on the solve; one move is counted per legal slide; exactly one completion record per run.
- Reset returns to the same starting board with moves, timer and that run's magic uses at zero, and abandons the server run (no false completion).

**Elf version requirements**
- **BFS, DFS, A\*** (`js/solvers.js`) with node budgets, run in a Web Worker so the page never freezes. Each reports expanded nodes, max frontier, time and solution length; a budget hit is a **cutoff**, stored without a solution and never as a win.
- **Difficulty-targeted generation** (`js/generator.js`): a seeded walk of legal moves, steered by the heuristic, then *measured*. 3×3 and 4×4 use the exact A* optimum; larger boards use Manhattan + linear conflict, an admissible lower bound, labelled as such. Boards outside the requested band are rejected and retried.
- **AI-enhanced shuffling**: the walk prefers the move that pushes the heuristic toward the target band, instead of unmeasured random shuffles.
- **Generated soundscape** (`js/audio.js`, Web Audio, no files): a pad that brightens as the board approaches solved, ticks whose pitch follows nodes expanded during a search, a falling tone on cutoff, an arpeggio on a win. Starts only from the "Start sound" button, stops from the same button, never autoplays after reload.
- **Analytics dashboard** (Stats tab): per-algorithm runs, solved, cutoffs, mean expanded/time/length (solved runs only), player efficiency over time, leaderboard, most played boards, server timings. All from stored rows, with sample sizes.
- **Celebration**: falling snow, the completed picture and a chord; snow is off under reduced motion.

**Three modes, each with its own picture and rule**
| Mode | Artwork | Gameplay identity |
|---|---|---|
| Snowfall Village | `img/snowfall.svg` | Practice: numbers on, movable tiles outlined |
| Aurora Ridge | `img/aurora.svg` | Measured: numbers off, live "moves left" estimate from the A* heuristic |
| Toy Workshop | `img/workshop.svg` | Race the elf: your moves against the A*-verified best, live |

All three pictures were drawn for this project as SVG.

**Undergraduate custom features**
1. **Festive theme system**: day 06:00–17:59, night otherwise; the **Aurora** theme is earned when the last 3 verified runs average ≥ 0.85 efficiency. A saved day/night preference overrides both. Rule: `js/theme.js` and `performance_theme()` in `api/puzzle_rules.php`; stored in `profiles.theme_name` / `theme_reason`.
2. **Gifts**: six achievements awarded by the server on completion (`award_gifts()` in `api/sessions.php`); the `(user_id, gift_code)` primary key prevents duplicates.
3. **Holiday magic power-ups**: snowflakes earned by solving (+1, +2 at ≥ 90% efficiency), spent on a Hint (A* next move) or a 3-second Preview. Easy allows 3 uses per run, medium 2, hard 1. Balance and per-run use are updated in one transaction; a refused spend rolls back.
4. **Christmas story mode**: five chapters stored in `story_chapters`; each unlocks on a completed run meeting its requirement and is stored in `story_progress`. Locked text is never sent to the browser; skipping ahead is refused.

**Accounts and security**
- Register / sign in with `password_hash`, session id regenerated on sign-in, 5 failed attempts lock the account for 5 minutes.
- Every POST carries a CSRF token. Every query is a prepared statement. Inputs are type-checked (no string-to-number coercion), range-checked and pattern-checked; malformed JSON is a 400.
- The server **replays every submitted move list** against the stored starting board before recording a completion, recomputes the move count, and rejects impossible times.

---

## Files

```
index.html              page structure: Play, Solver lab, Stats, Story, Account
css/style.css           layout, day / night / aurora themes, reduced motion
js/app.js               page controller: owns client state, input, rendering, API calls
js/puzzle.js            pure rules: moves, solvability, heuristics, seeded RNG
js/solvers.js           BFS, DFS, A*, hint
js/generator.js         measured, difficulty-targeted generation
js/solver-worker.js     runs searches and generation off the main thread
js/theme.js             theme rule (pure, unit-tested)
js/audio.js             generated soundscape
js/api.js               every fetch; turns responses into saved / rejected / db / timeout / network
api/lib.php             JSON responses, validation, PDO, sessions, CSRF, analytics logging
api/puzzle_rules.php    server copy of the rules: parity, move replay, heuristic, difficulty bands
api/story_rules.php     chapter requirements
api/auth.php            register, sign in, sign out, current account
api/preferences.php     save preferences
api/sessions.php        run lifecycle: start, complete, abandon, magic
api/solver_runs.php     save / list BFS-DFS-A* runs
api/leaderboard.php     ranked completed runs
api/analytics.php       aggregates for the Stats tab
api/gifts.php, story.php
database/schema.sql     hand-written MySQL schema + seed rows (13 tables)
tests/engine.test.mjs   20 Node tests for rules, solvers, generator, theme
tests/api_test.php      56 HTTP contract tests for the PHP API
tests/run_api_tests.sh  runs api_test.php against a throwaway SQLite copy (local only)
tests/schema_sqlite.sql SQLite translation of the schema, for local tests only
docs/                   evidence table, Q&A answer index, development journal
```

## Database

13 tables in four groups: **users** (`users`, `user_auth`, `profiles`, `preferences`), **sessions** (`game_sessions`, `magic_ledger`), **puzzles** (`puzzles` with difficulty, measure method and solution path; `solver_runs`), **analytics** (`analytics_events`), plus `gifts`, `user_gifts`, `story_chapters`, `story_progress`. Foreign keys, unique keys for duplicate protection, and indexes for the leaderboard (`ix_sessions_board`) and per-player history.

## Deploying on Codd

1. Copy the project into your Codd web folder (for example `~/public_html/project3/`).
2. Create the tables with the MySQL command line, using your course-assigned database (no phpMyAdmin or Workbench):
   ```bash
   mysql -h "$PUZZLE_DB_HOST" -u "$PUZZLE_DB_USER" -p "$PUZZLE_DB_NAME" < database/schema.sql
   ```
   The file has no `CREATE DATABASE` or `USE` line on purpose.
3. Copy `api/config.example.php` to `api/config.local.php` on the server and fill in `PUZZLE_DB_HOST`, `PUZZLE_DB_PORT`, `PUZZLE_DB_NAME`, `PUZZLE_DB_USER`, `PUZZLE_DB_PASS`. That file is git-ignored and denied by `api/.htaccess`. Environment variables with the same names take priority if your server passes them to PHP.
4. Open the app, create an account, solve a 3×3 easy board, then check the row in MySQL:
   ```sql
   SELECT id, size, difficulty, status, moves, time_ms, efficiency FROM game_sessions ORDER BY id DESC LIMIT 5;
   ```
5. Run the API tests against Codd (creates a `t_` test user):
   ```bash
   API_BASE="https://codd.cs.gsu.edu/~YOUR_CODD_USER/project3/api/" php tests/api_test.php
   ```

## API contract

All responses are JSON: `{"ok": true, "data": {…}}` or `{"ok": false, "error": {"code", "message", "field"?}}`.

| Endpoint | Method | Body / query | Success | Main failures |
|---|---|---|---|---|
| `auth.php` | GET | – | `{user, csrf, profile, preferences}` | 503 |
| `auth.php` | POST | `{action: register\|login\|logout, username, password}` | 201 / 200 | 422 validation, 409 taken, 401 wrong password, 429 locked |
| `preferences.php` | POST | `{theme_mode, show_numbers, reduce_motion, default_mode, default_size}` | 200 | 401, 422 |
| `sessions.php` | POST start | `{mode, size, tiles, difficulty, measure_method, solution_path?, seed?}` | 201 `{session_id, difficulty_value, magic_cap}` | 422 unsolvable / wrong difficulty / fake path |
| `sessions.php` | POST complete | `{session_id, path, time_ms}` | 200 `{moves, efficiency, magic_balance, gifts_earned, story_unlocked, theme}` | 422 illegal or unsolved path, 409 already recorded |
| `sessions.php` | POST magic | `{session_id, kind: hint\|preview}` | 200 `{magic_balance, magic_left}` | 409 no balance / per-run cap / run over |
| `sessions.php` | POST abandon | `{session_id}` | 200 | 409 already ended, 404 |
| `sessions.php?action=mine` | GET | – | `{sessions}` | 401 |
| `solver_runs.php` | POST | `{size, tiles, algorithm, budget, depth_limit?, status, expanded, max_frontier, time_ms, solution_path\|null}` | 201 `{run_id, solution_length}` | 422 cutoff with a path, path that does not solve |
| `leaderboard.php` | GET | `size, difficulty, assisted, limit` | `{rows}` fewest moves → time → finish time | 422 |
| `analytics.php`, `gifts.php`, `story.php` | GET | – | aggregates / inventory / chapters | 503 |
| `story.php` | POST | `{chapter, session_id}` | 200 | 409 out of order or requirement not met |

HTTP codes: 400 malformed JSON · 401 sign-in needed · 403 CSRF · 404 · 405 · 409 conflict · 422 validation · 429 locked · 500 query failed · 503 database unavailable.

## Tests

```bash
npm test              # 20 engine tests: node --test tests/engine.test.mjs
npm run test:api      # 56 API tests against a throwaway SQLite copy (local only)
```

**Invariant regression pair:** `BROKEN_SHUFFLE=1 npm test` swaps in a random-permutation shuffle and the test *every shuffled board is solvable* fails; without the flag it passes.

**Recorded anchor board** (seed 2026): `5,3,8,7,4,2,1,0,6`, optimal 19. Node counts are deterministic: BFS 21,624 nodes, A* 147, DFS a 37-move path after 67,028 nodes. With budget 50, all three report a cutoff and store no solution. Times vary per machine; record your own from the Solver lab for the video.

**Failure simulation** (app-scoped, never touches Codd's MySQL service):
- `index.html?simulate=db-down`: the API refuses to open its own connection and returns 503. The page shows a banner and keeps results in this visit only.
- `index.html?simulate=offline`: requests go to a missing folder (network failure).
- Remove the parameter to recover.

## Known limitations

- Exact search is limited to 3×3 and 4×4. Larger boards are measured by an admissible lower bound, and hints there are heuristic estimates; the UI says so.
- 4×4 "hard" is verified by A* up to a 120,000-node budget; boards beyond that fall back to the lower bound.
- The difficulty bands exist twice, in `js/generator.js` and `api/puzzle_rules.php`, and must be changed together. See the D5 refactor plan in `docs/QA_INDEX.md`.
- A run started while signed out stays in that visit, even if you sign in before solving it.
- Local tests use SQLite (`tests/`); only Codd's MySQL is the real database.

## Checking the data

Run the verification queries on Codd using the MySQL command line:

    mysql -h "$PUZZLE_DB_HOST" -P "$PUZZLE_DB_PORT" -u "$PUZZLE_DB_USER" -p "$PUZZLE_DB_NAME" < database/verify.sql

The first three queries check for data integrity violations.
The fourth displays the ordered leaderboard.
