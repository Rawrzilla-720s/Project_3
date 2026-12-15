-- Elf AI Workshop: Fifteen Puzzle schema (MySQL 5.7+ / 8.x, InnoDB, utf8mb4)
--
-- Hand-written for the course-assigned database on Codd. Run it with the MySQL CLI:
--
--   mysql -h "$PUZZLE_DB_HOST" -P "$PUZZLE_DB_PORT" -u "$PUZZLE_DB_USER" -p "$PUZZLE_DB_NAME" < database/schema.sql
--
-- There is deliberately no CREATE DATABASE or USE line: the database name comes from the
-- course assignment and is selected on the command line above.
--
-- Tables, grouped by the assignment's four required areas:
--   User management ... users, user_auth, profiles, preferences
--   Game sessions ..... game_sessions, magic_ledger
--   Puzzle storage .... puzzles, solver_runs
--   Analytics ......... analytics_events (plus solver_runs and game_sessions aggregates)
--   Track features .... gifts, user_gifts, story_chapters, story_progress

SET NAMES utf8mb4;

DROP TABLE IF EXISTS story_progress;
DROP TABLE IF EXISTS story_chapters;
DROP TABLE IF EXISTS user_gifts;
DROP TABLE IF EXISTS gifts;
DROP TABLE IF EXISTS analytics_events;
DROP TABLE IF EXISTS magic_ledger;
DROP TABLE IF EXISTS solver_runs;
DROP TABLE IF EXISTS game_sessions;
DROP TABLE IF EXISTS puzzles;
DROP TABLE IF EXISTS preferences;
DROP TABLE IF EXISTS profiles;
DROP TABLE IF EXISTS user_auth;
DROP TABLE IF EXISTS users;

-- ---------------------------------------------------------------- user management

CREATE TABLE users (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username    VARCHAR(24)  NOT NULL,
  created_at  DATETIME     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Password hashes live apart from the public user row (password_hash(), bcrypt/argon).
CREATE TABLE user_auth (
  user_id          INT UNSIGNED NOT NULL,
  password_hash    VARCHAR(255) NOT NULL,
  failed_attempts  TINYINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until     DATETIME NULL,
  last_login_at    DATETIME NULL,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_auth_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- magic_balance is a cached total; magic_ledger holds every change that produced it.
CREATE TABLE profiles (
  user_id        INT UNSIGNED NOT NULL,
  display_name   VARCHAR(40)  NOT NULL,
  magic_balance  INT UNSIGNED NOT NULL DEFAULT 3,
  theme_name     VARCHAR(12)  NOT NULL DEFAULT 'time',
  theme_reason   VARCHAR(80)  NULL,
  updated_at     DATETIME     NOT NULL,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_profile_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE preferences (
  user_id         INT UNSIGNED NOT NULL,
  theme_mode      ENUM('auto','day','night') NOT NULL DEFAULT 'auto',
  show_numbers    TINYINT(1) NOT NULL DEFAULT 1,
  reduce_motion   TINYINT(1) NOT NULL DEFAULT 0,
  default_mode    ENUM('snowfall','aurora','workshop') NOT NULL DEFAULT 'snowfall',
  default_size    TINYINT UNSIGNED NOT NULL DEFAULT 4,
  updated_at      DATETIME NOT NULL,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_pref_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------- puzzle storage

-- One row per distinct starting board. tiles is the comma list read row by row, 0 = blank.
-- difficulty_value is the A*-verified optimal length when measure_method = 'astar_optimal',
-- otherwise the Manhattan + linear-conflict lower bound ('heuristic_bound').
CREATE TABLE puzzles (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  size              TINYINT UNSIGNED NOT NULL,
  tiles             VARCHAR(400) NOT NULL,
  tiles_hash        CHAR(40) NOT NULL,
  difficulty        ENUM('easy','medium','hard') NOT NULL,
  difficulty_value  SMALLINT UNSIGNED NOT NULL,
  measure_method    ENUM('astar_optimal','heuristic_bound') NOT NULL,
  solution_path     TEXT NULL,
  generator_seed    INT UNSIGNED NULL,
  times_played      INT UNSIGNED NOT NULL DEFAULT 0,
  created_by        INT UNSIGNED NULL,
  created_at        DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_puzzles_board (size, tiles_hash),
  KEY ix_puzzles_popular (times_played),
  CONSTRAINT fk_puzzle_creator FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------- game sessions

-- Every run a signed-in player starts. status moves active -> completed | abandoned once.
-- moves and path are recomputed by the server from the submitted move list.
CREATE TABLE game_sessions (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         INT UNSIGNED NOT NULL,
  puzzle_id       INT UNSIGNED NOT NULL,
  mode            ENUM('snowfall','aurora','workshop') NOT NULL,
  size            TINYINT UNSIGNED NOT NULL,
  difficulty      ENUM('easy','medium','hard') NOT NULL,
  status          ENUM('active','completed','abandoned') NOT NULL DEFAULT 'active',
  moves           INT UNSIGNED NULL,
  time_ms         INT UNSIGNED NULL,
  path            MEDIUMTEXT NULL,
  optimal_length  SMALLINT UNSIGNED NULL,
  efficiency      DECIMAL(5,4) NULL,
  magic_used      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  assisted        TINYINT(1) NOT NULL DEFAULT 0,
  started_at      DATETIME NOT NULL,
  ended_at        DATETIME NULL,
  PRIMARY KEY (id),
  KEY ix_sessions_user (user_id, status, ended_at),
  KEY ix_sessions_board (size, difficulty, assisted, status, moves, time_ms),
  CONSTRAINT fk_session_user   FOREIGN KEY (user_id)   REFERENCES users (id)   ON DELETE CASCADE,
  CONSTRAINT fk_session_puzzle FOREIGN KEY (puzzle_id) REFERENCES puzzles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Every earn (+) and spend (-) of magic snowflakes.
CREATE TABLE magic_ledger (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  session_id  INT UNSIGNED NULL,
  delta       SMALLINT NOT NULL,
  reason      ENUM('welcome','solve','efficient_solve','hint','preview') NOT NULL,
  created_at  DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY ix_ledger_user (user_id, created_at),
  CONSTRAINT fk_ledger_user    FOREIGN KEY (user_id)    REFERENCES users (id)         ON DELETE CASCADE,
  CONSTRAINT fk_ledger_session FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per BFS / DFS / A* run in the solver lab. A cutoff has no solution_length.
-- Solver runs never create or complete a game session.
CREATE TABLE solver_runs (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id          INT UNSIGNED NULL,
  puzzle_id        INT UNSIGNED NOT NULL,
  algorithm        ENUM('bfs','dfs','astar') NOT NULL,
  budget           INT UNSIGNED NOT NULL,
  depth_limit      SMALLINT UNSIGNED NULL,
  status           ENUM('solved','cutoff') NOT NULL,
  expanded         INT UNSIGNED NOT NULL,
  max_frontier     INT UNSIGNED NOT NULL,
  time_ms          DECIMAL(10,2) NOT NULL,
  solution_length  SMALLINT UNSIGNED NULL,
  created_at       DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY ix_runs_algo (algorithm, status),
  KEY ix_runs_puzzle (puzzle_id),
  CONSTRAINT fk_run_user   FOREIGN KEY (user_id)   REFERENCES users (id)   ON DELETE SET NULL,
  CONSTRAINT fk_run_puzzle FOREIGN KEY (puzzle_id) REFERENCES puzzles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------- analytics

-- Player behaviour and system performance: generation time, API save time, rejections.
CREATE TABLE analytics_events (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      INT UNSIGNED NULL,
  event_type   VARCHAR(32) NOT NULL,
  detail       VARCHAR(255) NULL,
  duration_ms  DECIMAL(10,2) NULL,
  created_at   DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY ix_events_type (event_type, created_at),
  CONSTRAINT fk_event_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------- undergraduate features

CREATE TABLE gifts (
  code         VARCHAR(20)  NOT NULL,
  name         VARCHAR(40)  NOT NULL,
  description  VARCHAR(160) NOT NULL,
  PRIMARY KEY (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The composite primary key is the duplicate guard: a gift can be earned once per player.
CREATE TABLE user_gifts (
  user_id     INT UNSIGNED NOT NULL,
  gift_code   VARCHAR(20)  NOT NULL,
  session_id  INT UNSIGNED NULL,
  earned_at   DATETIME     NOT NULL,
  PRIMARY KEY (user_id, gift_code),
  CONSTRAINT fk_ug_user    FOREIGN KEY (user_id)    REFERENCES users (id)         ON DELETE CASCADE,
  CONSTRAINT fk_ug_gift    FOREIGN KEY (gift_code)  REFERENCES gifts (code),
  CONSTRAINT fk_ug_session FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE story_chapters (
  chapter         TINYINT UNSIGNED NOT NULL,
  title           VARCHAR(60)  NOT NULL,
  body            TEXT         NOT NULL,
  req_min_size    TINYINT UNSIGNED NOT NULL,
  req_difficulty  ENUM('easy','medium','hard') NOT NULL,
  req_mode        ENUM('snowfall','aurora','workshop') NULL,
  req_unassisted  TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (chapter)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE story_progress (
  user_id      INT UNSIGNED NOT NULL,
  chapter      TINYINT UNSIGNED NOT NULL,
  session_id   INT UNSIGNED NULL,
  unlocked_at  DATETIME NOT NULL,
  PRIMARY KEY (user_id, chapter),
  CONSTRAINT fk_sp_user    FOREIGN KEY (user_id)    REFERENCES users (id)              ON DELETE CASCADE,
  CONSTRAINT fk_sp_chapter FOREIGN KEY (chapter)    REFERENCES story_chapters (chapter),
  CONSTRAINT fk_sp_session FOREIGN KEY (session_id) REFERENCES game_sessions (id)      ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------- seed data

INSERT INTO gifts (code, name, description) VALUES
  ('first_thaw',  'First thaw',     'Solve any puzzle.'),
  ('elf_perfect', 'Elf-perfect',    'Solve a puzzle in exactly the A*-verified optimal number of moves.'),
  ('big_sleigh',  'Big sleigh',     'Solve a 6x6 board or larger.'),
  ('clear_head',  'Clear head',     'Solve a hard puzzle without spending magic.'),
  ('three_scenes','Three scenes',   'Solve a puzzle in all three modes: Snowfall, Aurora and Workshop.'),
  ('quick_paws',  'Quick paws',     'Solve a 3x3 board in under 20 seconds.');

INSERT INTO story_chapters (chapter, title, body, req_min_size, req_difficulty, req_mode, req_unassisted) VALUES
  (1, 'The engine coughs',
   'On the longest night of the year the workshop''s old sorting engine hiccups and throws every toy picture into a jumble. Pip, the youngest elf, is handed a lantern and told to put the first picture back together before the bells ring.',
   3, 'easy', NULL, 0),
  (2, 'Pip reads the gears',
   'Inside the engine Pip finds three little machines that sort in different ways: one checks every nearby arrangement in turn, one dives down a single path as far as it can, and one guesses which way is closest to home. Pip copies their notes into a frosty notebook.',
   4, 'easy', NULL, 0),
  (3, 'Lights over the ridge',
   'The aurora wakes above the workshop and the engine hums in time with it. Pip notices the careful machine, the one that guesses, never wastes a step when its guess is honest. The head elf nods: an honest guess never overestimates the distance.',
   4, 'medium', 'aurora', 0),
  (4, 'The big sleigh boards',
   'The sleigh-sized boards arrive, far too big for the careful machine to check every path. Pip learns to steer by the guess alone, slide by slide, and to write down when the machine had to stop rather than pretend it finished.',
   6, 'easy', NULL, 0),
  (5, 'No magic left',
   'With the last snowflake spent, Pip solves a hard board alone. The engine settles, the picture is whole, and the workshop lights the window for the night. Pip keeps the notebook, in case the engine ever coughs again.',
   4, 'hard', NULL, 1);
