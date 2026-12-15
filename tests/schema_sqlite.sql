-- LOCAL TESTS ONLY. A SQLite translation of database/schema.sql so tests/run_api_tests.sh can
-- exercise the real PHP endpoints on a laptop without MySQL. The deployed app uses Codd's
-- MySQL and database/schema.sql; this file is never used on Codd.
-- ENUMs become TEXT with CHECK constraints; AUTO_INCREMENT becomes INTEGER PRIMARY KEY.

PRAGMA foreign_keys = ON;

CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE user_auth (
  user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL, failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT NULL, last_login_at TEXT NULL);
CREATE TABLE profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  display_name TEXT NOT NULL, magic_balance INTEGER NOT NULL DEFAULT 3 CHECK (magic_balance >= 0),
  theme_name TEXT NOT NULL DEFAULT 'time', theme_reason TEXT NULL, updated_at TEXT NOT NULL);
CREATE TABLE preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  theme_mode TEXT NOT NULL DEFAULT 'auto' CHECK (theme_mode IN ('auto','day','night')),
  show_numbers INTEGER NOT NULL DEFAULT 1, reduce_motion INTEGER NOT NULL DEFAULT 0,
  default_mode TEXT NOT NULL DEFAULT 'snowfall' CHECK (default_mode IN ('snowfall','aurora','workshop')),
  default_size INTEGER NOT NULL DEFAULT 4, updated_at TEXT NOT NULL);
CREATE TABLE puzzles (
  id INTEGER PRIMARY KEY, size INTEGER NOT NULL, tiles TEXT NOT NULL, tiles_hash TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard')),
  difficulty_value INTEGER NOT NULL,
  measure_method TEXT NOT NULL CHECK (measure_method IN ('astar_optimal','heuristic_bound')),
  solution_path TEXT NULL, generator_seed INTEGER NULL, times_played INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NULL REFERENCES users (id) ON DELETE SET NULL, created_at TEXT NOT NULL,
  UNIQUE (size, tiles_hash));
CREATE TABLE game_sessions (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  puzzle_id INTEGER NOT NULL REFERENCES puzzles (id) ON DELETE CASCADE,
  mode TEXT NOT NULL, size INTEGER NOT NULL, difficulty TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','abandoned')),
  moves INTEGER NULL, time_ms INTEGER NULL, path TEXT NULL, optimal_length INTEGER NULL,
  efficiency REAL NULL, magic_used INTEGER NOT NULL DEFAULT 0, assisted INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL, ended_at TEXT NULL);
CREATE INDEX ix_sessions_board ON game_sessions (size, difficulty, assisted, status, moves, time_ms);
CREATE TABLE magic_ledger (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  session_id INTEGER NULL REFERENCES game_sessions (id) ON DELETE SET NULL,
  delta INTEGER NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE solver_runs (
  id INTEGER PRIMARY KEY, user_id INTEGER NULL REFERENCES users (id) ON DELETE SET NULL,
  puzzle_id INTEGER NOT NULL REFERENCES puzzles (id) ON DELETE CASCADE,
  algorithm TEXT NOT NULL CHECK (algorithm IN ('bfs','dfs','astar')), budget INTEGER NOT NULL,
  depth_limit INTEGER NULL, status TEXT NOT NULL CHECK (status IN ('solved','cutoff')),
  expanded INTEGER NOT NULL, max_frontier INTEGER NOT NULL, time_ms REAL NOT NULL,
  solution_length INTEGER NULL, created_at TEXT NOT NULL);
CREATE TABLE analytics_events (
  id INTEGER PRIMARY KEY, user_id INTEGER NULL REFERENCES users (id) ON DELETE SET NULL,
  event_type TEXT NOT NULL, detail TEXT NULL, duration_ms REAL NULL, created_at TEXT NOT NULL);
CREATE TABLE gifts (code TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL);
CREATE TABLE user_gifts (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  gift_code TEXT NOT NULL REFERENCES gifts (code),
  session_id INTEGER NULL REFERENCES game_sessions (id) ON DELETE SET NULL,
  earned_at TEXT NOT NULL, PRIMARY KEY (user_id, gift_code));
CREATE TABLE story_chapters (
  chapter INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, req_min_size INTEGER NOT NULL,
  req_difficulty TEXT NOT NULL, req_mode TEXT NULL, req_unassisted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE story_progress (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  chapter INTEGER NOT NULL REFERENCES story_chapters (chapter),
  session_id INTEGER NULL REFERENCES game_sessions (id) ON DELETE SET NULL,
  unlocked_at TEXT NOT NULL, PRIMARY KEY (user_id, chapter));

INSERT INTO gifts VALUES
  ('first_thaw','First thaw','Solve any puzzle.'),
  ('elf_perfect','Elf-perfect','Solve a puzzle in exactly the A*-verified optimal number of moves.'),
  ('big_sleigh','Big sleigh','Solve a 6x6 board or larger.'),
  ('clear_head','Clear head','Solve a hard puzzle without spending magic.'),
  ('three_scenes','Three scenes','Solve a puzzle in all three modes: Snowfall, Aurora and Workshop.'),
  ('quick_paws','Quick paws','Solve a 3x3 board in under 20 seconds.');

INSERT INTO story_chapters VALUES
  (1,'The engine coughs','Chapter one text (test copy).',3,'easy',NULL,0),
  (2,'Pip reads the gears','Chapter two text (test copy).',4,'easy',NULL,0),
  (3,'Lights over the ridge','Chapter three text (test copy).',4,'medium','aurora',0),
  (4,'The big sleigh boards','Chapter four text (test copy).',6,'easy',NULL,0),
  (5,'No magic left','Chapter five text (test copy).',4,'hard',NULL,1);
