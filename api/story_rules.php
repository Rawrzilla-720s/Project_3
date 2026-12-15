<?php
// Story progression rules, shared by sessions.php (automatic unlock on completion) and
// story.php (explicit unlock request). Progress only moves forward one chapter at a time,
// and only on a completed run that meets the next chapter's stored requirement.

/** Highest unlocked chapter for the player, 0 when none. */
function story_level(int $uid): int
{
    return (int) q('SELECT COALESCE(MAX(chapter), 0) FROM story_progress WHERE user_id = ?', [$uid])->fetchColumn();
}

/** Returns null when the run qualifies, otherwise the reason it does not. */
function chapter_blocker(array $chapter, array $session): ?string
{
    if ($session['status'] !== 'completed') {
        return 'the run is not completed';
    }
    if ((int) $session['size'] < (int) $chapter['req_min_size']) {
        return "it needs a {$chapter['req_min_size']}x{$chapter['req_min_size']} board or larger";
    }
    if (difficulty_rank($session['difficulty']) < difficulty_rank($chapter['req_difficulty'])) {
        return "it needs {$chapter['req_difficulty']} difficulty or harder";
    }
    if ($chapter['req_mode'] !== null && $session['mode'] !== $chapter['req_mode']) {
        return "it needs the {$chapter['req_mode']} mode";
    }
    if ((int) $chapter['req_unassisted'] === 1 && (int) $session['magic_used'] > 0) {
        return 'it needs a run without magic';
    }
    return null;
}

/** Called inside the completion transaction. Returns the unlocked chapter summary or null. */
function try_unlock_next_chapter(int $uid, int $sessionId): ?array
{
    $next = story_level($uid) + 1;
    $chapter = q('SELECT * FROM story_chapters WHERE chapter = ?', [$next])->fetch();
    if (!$chapter) {
        return null;
    }
    $session = q('SELECT * FROM game_sessions WHERE id = ? AND user_id = ?', [$sessionId, $uid])->fetch();
    if (!$session || chapter_blocker($chapter, $session) !== null) {
        return null;
    }
    try {
        q('INSERT INTO story_progress (user_id, chapter, session_id, unlocked_at) VALUES (?, ?, ?, ?)', [$uid, $next, $sessionId, now()]);
    } catch (PDOException $e) {
        if (is_duplicate($e)) {
            return null;
        }
        throw $e;
    }
    return ['chapter' => $next, 'title' => $chapter['title']];
}
