-- 1. Detect duplicate completion rewards.
SELECT session_id, COUNT(*) AS completions
FROM magic_ledger
WHERE reason = 'solve'
AND session_id IS NOT NULL
GROUP BY session_id
HAVING COUNT(*) > 1;

-- 2. Detect incorrect magic balances.
SELECT p.user_id, p.magic_balance,
       COALESCE(SUM(m.delta), 0) AS ledger_balance
FROM profiles p
LEFT JOIN magic_ledger m ON p.user_id = m.user_id
GROUP BY p.user_id, p.magic_balance
HAVING p.magic_balance <> COALESCE(SUM(m.delta), 0);

-- 3. Detect cutoffs incorrectly stored as solutions.
SELECT id, algorithm, status, solution_length
FROM solver_runs
WHERE status = 'cutoff'
AND solution_length IS NOT NULL;

-- 4. Display ranked unassisted 4x4 medium runs.
SELECT u.username, s.moves, s.time_ms, s.ended_at
FROM game_sessions s
JOIN users u ON u.id = s.user_id
WHERE s.status = 'completed'
AND s.size = 4
AND s.difficulty = 'medium'
AND s.assisted = 0
ORDER BY s.moves ASC, s.time_ms ASC,
         s.ended_at ASC, s.id ASC;