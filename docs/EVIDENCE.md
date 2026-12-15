# Feature evidence

One row per feature, following the five-check feature contract: trigger → state owner and readback → failure case → test or artifact → implementer and source. **Implementer** is for the team to fill in honestly; the rubric scores individual attribution, and a commit or pull request should back each name.

## Shared engineering (A–F)

| Rubric | Feature | Trigger | State owner, readback | Failure / edge case | Test or artifact | Implementer, source |
|---|---|---|---|---|---|---|
| A1 | Three image modes | Mode select | `state.puzzle.mode` → tile backgrounds; `game_sessions.mode` | Mode change mid-run applies to next puzzle only | Visual check, 3 SVGs in `img/` | _fill_ · `js/app.js` `buildBoard`, `img/*.svg` |
| A2 | Responsive layout | Resize | CSS grid, `@media (max-width: 960px / 600px)` | 10×10 at 390px: no horizontal overflow | Browser check at 390 and 1440 | _fill_ · `css/style.css` |
| A3 | Keyboard play | Arrow keys, Tab to movable tiles | `state.run.board` | Arrow with no tile in that direction: status message, nothing changes | Manual keyboard-only run | _fill_ · `js/app.js` keydown handler, `renderBoard` |
| A4 | Soundscape | "Start sound" button | `Soundscape.on` (never stored) | Reload is always silent | Manual: reload after starting sound | _fill_ · `js/audio.js` |
| B1 | Legal moves | Tile click / key / swipe | `state.run.board`, `run.path` | Non-adjacent tile: board and move count unchanged | `engine.test.mjs` "illegal move…" | _fill_ · `js/puzzle.js` `moveTile` |
| B2 | Solvable shuffle, reset | New puzzle / Reset | `state.puzzle.start`; server re-checks parity | Unsolvable board POSTed → 422 | `engine.test.mjs` parity + regression pair; `api_test.php` "Unsolvable board…" | _fill_ · `js/generator.js`, `api/puzzle_rules.php` `is_solvable` |
| B3 | Sizes 3–10 | Size select | `state.puzzle.start.size` | Size 5 → 422 on server | `engine.test.mjs` all sizes; `api_test.php` "Size outside…" | _fill_ |
| B4 | Run lifecycle | First move / solve | `run.status`, timer; `game_sessions.status` | Duplicate completion → 409 | `api_test.php` "Submitting the same run again…" | _fill_ · `js/app.js` `commit`, `finish`; `api/sessions.php` |
| B5 | AI-enhanced generation | New puzzle | `generate()` result, `puzzles.difficulty_value`, `measure_method` | Wrong difficulty claim → 422 | `engine.test.mjs` "generated difficulty lands…" | _fill_ · `js/generator.js` |
| C1 | State & architecture | Any move | `state` object in `js/app.js` | Invariant `assertBoard` | Architecture section of QA_INDEX | _fill_ |
| C2 | BFS, DFS, A*, targeted generation | Solver lab buttons | `state.lab.results`; `solver_runs` rows | Budget 50 → cutoff, no path stored | `engine.test.mjs` "low budget is a cutoff…"; `api_test.php` cutoff cases | _fill_ · `js/solvers.js` |
| C3 | Honest analytics | Open Stats | `api/analytics.php` aggregates | Cutoffs excluded from means, counted separately | Stats tab with n per row | _fill_ |
| D1 | API contract | Every fetch | `js/api.js` → `api/*.php` | Non-JSON → network error message | README API table | _fill_ |
| D2 | Server validation | POST bodies | `api/lib.php` `field_*` | Malformed JSON 400; `"3"` for size 422 | `api_test.php` validation cases | _fill_ |
| D3 | Failure paths | `?simulate=db-down` | `describeFailure` in `js/api.js` | 503 vs 422 vs timeout vs network | Banner + "visit only" status | _fill_ |
| D4 | Auth & authority | Sign in, run actions | PHP session `uid`, CSRF token | Other player's run → 404; no CSRF → 403 | `api_test.php` | _fill_ · `api/auth.php` |
| E1 | Full schema | – | `database/schema.sql` (13 tables) | – | Run through the MySQL CLI on Codd | _fill_ |
| E2 | Persistence & ranking | Solve | `game_sessions` → `leaderboard.php` | Assisted and unassisted never mixed | Reload Stats after a solve | _fill_ |
| E3 | Integrity | Magic spend | One transaction: `profiles` + `game_sessions` + `magic_ledger` | 4th use on easy → 409, balance unchanged | `api_test.php` "Refused use left the balance unchanged" | _fill_ |
| E4 | Codd workflow | – | `api/config.local.php` (git-ignored) | No credentials in the repository | README deploy steps | _fill_ |
| F1 | End-to-end resilience | `?simulate=db-down`, then reload without it | `state.online` | Truthful fallback, then recovery | Video segment | _fill_ |
| F2 | Reproducible tests | `npm test`, `npm run test:api` | – | `BROKEN_SHUFFLE=1` failing/passing pair | `tests/` | _fill_ |
| F3 | Release | – | README | Known limitations listed | README | _fill_ |

## Undergraduate features (G)

| Feature | Trigger | State owner, readback | Failure / boundary | Test | Implementer, source |
|---|---|---|---|---|---|
| Festive theme system | Finish a run; clock passes 18:00 | `profiles.theme_name`, `theme_reason`; `preferences.theme_mode` | 0.85 vs 0.8497 efficiency; 17:59 vs 18:00; manual preference wins | `engine.test.mjs` theme tests | _fill_ · `js/theme.js`, `api/puzzle_rules.php` `performance_theme` |
| Gifts | Finish a qualifying run | `user_gifts` (PK user + gift) → `gifts.php` | Repeat completion → no duplicate | `api_test.php` "Repeat completion earns no duplicate gift" | _fill_ · `api/sessions.php` `award_gifts` |
| Magic power-ups | Get a Hint / Preview Picture buttons; earned on completion | `profiles.magic_balance`, `game_sessions.magic_used`, `magic_ledger` | Per-run cap, zero balance, finished run → 409, rollback | `api_test.php` magic cases | _fill_ · `api/sessions.php` magic action |
| Story mode | Finish a run meeting the next chapter's requirement | `story_progress` → `story.php` GET (bodies only for unlocked) | Skip ahead / wrong board → 409, level unchanged | `api_test.php` story cases | _fill_ · `api/story_rules.php` |
