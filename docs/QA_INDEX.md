# Presentation answer index

The team covers one question from each of Q1–Q11 plus all five Q12 defenses (16 answers minimum) in one 20–25 minute video (1200–1500 seconds) at 1080p. Fill in the speaker, course level and timestamp after recording. The "evidence to show" column points at real code and demos in this repository; the explanation must be in your own words.

| # | Topic | Speaker / level | Question chosen | Evidence to show | Timestamp |
|---|---|---|---|---|---|
| Q1 | Puzzle logic | | CQ1-U: legal moves on a recorded board | Recorded board `5,3,8,7,4,2,1,0,6`; `moveTile` / `applyMove` in `js/puzzle.js`; click a far tile → "Nothing changed"; `isSolvable` parity rule | |
| Q2 | Data flow | | CQ2-U: one action to API result | Solve a 3×3 → `finish()` → `api.completeSession` → `api/sessions.php` replays the path → response drives gifts, magic, story | |
| Q3 | Persistence | | CQ3-U: memory vs database | `state.run` (memory) vs `game_sessions` row; reload Stats; `?simulate=db-down` shows "visit only" is not saved | |
| Q4 | Validation | | CQ4-U: client vs server checks | Client: `checkCredentials`, `readLabBoard`. Server: `field_int` rejects `"3"`; illegal path → 422 and run stays active (`api_test.php`) | |
| Q5 | Accessibility | | CQ5-U: keyboard play | Tab reaches only movable tiles; arrow keys; status line is `aria-live`; tile names "Tile 7, row 2, column 3, can move" | |
| Q6 | Responsive | | CQ6-U: board sizes on narrow screens | 10×10 at 390px, no overflow; day/night/aurora themes; reduced motion turns off snow and slides. Fix found in testing: new boards flew in from the corner (journal) | |
| Q7 | Planning | | CQ7-U: first sprint goal | Journal and issues: engine + one saved run first, then features | |
| Q8 | Git & iteration | | CQ8-U: a commit that shows your work | Pick a real commit; before/after plus its test | |
| Q9 | Collaboration | | CQ9-U: handoff | Who built the API vs the page; one review comment that changed code | |
| Q10 | Architecture | | CQ10-U, Elf focus: where the solver separates a cutoff from a solution | `result()` in `js/solvers.js` sets `path: null` unless solved; `api/solver_runs.php` rejects a cutoff that carries a path; Stats counts cutoffs apart | |
| Q11 | Release | | CQ11-U: reproduce the release | README deploy steps, schema through the MySQL CLI, `npm test`, three submission links | |

## Q12 Implementation Defense (all five required)

| # | Defense | Speaker / level | Suggested material from this project | Timestamp |
|---|---|---|---|---|
| D1 | Full feature trace | | **Magic hint**: button in `index.html` → `useMagic()` → `api.useMagic` → `sessions.php` magic action (one transaction on `profiles`, `game_sessions`, `magic_ledger`) → response → `showHint()` asks the worker for A*'s next move → highlighted tile. Show the ledger row in MySQL. | |
| D2 | Bug discovery & fix | | **Analytics grouped by a missing column**: `solver_runs` has no `size`; the query failed, and the error handler reported "database unavailable" (503), which was false. Fix: join `puzzles`, and report query errors as 500. Regression: `api_test.php` "Analytics returns…" failed, then passed. (Journal, entry 3.) | |
| D3 | Architecture trade-off | | **Exact A\* vs heuristic bound for difficulty**: exact optimum on 3×3/4×4 (A* finishes), admissible bound on 6×6+ (A* would not finish). Measure it: run A* on a 6×6 board in the lab with a large budget and show the cutoff. Accepted cost: big-board labels are lower bounds. | |
| D4 | Data integrity scenario | | **Duplicate completion**: submit the same run twice → 409, magic balance unchanged; the conditional `UPDATE … WHERE status = 'active'` decides. Or a 4th magic use on easy → 409 and the transaction rolls back. | |
| D5 | Fragile area & refactor | | **Duplicated rules**: difficulty bands and the parity rule exist in both `js/generator.js` / `js/puzzle.js` and `api/puzzle_rules.php`. Plan: (1) move bands into one JSON file both read; (2) add a test that loads it in Node and PHP and compares outputs for 100 boards; (3) remove the copies. Regression check: `npm test` and `npm run test:api` stay green. | |

## Speaker template

```
Speaker / course level:
Selected question ID or topic + opening words:
My implemented contribution / decision:
Exact source revision and location:
Demo, test, SQL result, or journal evidence:
Final video timestamp:
```
