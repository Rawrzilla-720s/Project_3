<?php
// GET  api/story.php -> {level, chapters:[{chapter, title, unlocked, body?, requirement}]}
//      Bodies are only sent for unlocked chapters.
// POST api/story.php {chapter, session_id} -> unlock that chapter with a qualifying completed run.
//      Asking for any chapter other than the next one is rejected and progress is unchanged.

require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/story_rules.php';

$method = require_method('GET', 'POST');

if ($method === 'GET') {
    $uid = current_user_id();
    $level = $uid === null ? 0 : story_level($uid);
    $rows = q('SELECT * FROM story_chapters ORDER BY chapter')->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $n = (int) $r['chapter'];
        $out[] = [
            'chapter'     => $n,
            'title'       => $r['title'],
            'unlocked'    => $n <= $level,
            'body'        => $n <= $level ? $r['body'] : null,
            'requirement' => [
                'min_size'   => (int) $r['req_min_size'],
                'difficulty' => $r['req_difficulty'],
                'mode'       => $r['req_mode'],
                'unassisted' => (bool) $r['req_unassisted'],
            ],
        ];
    }
    respond(['level' => $level, 'signed_in' => $uid !== null, 'chapters' => $out]);
}

$in = read_json();
require_csrf($in);
$uid = require_user();
$chapterNo = field_int($in, 'chapter', 1, 255);
$sessionId = field_int($in, 'session_id', 1, PHP_INT_MAX);

$level = story_level($uid);
if ($chapterNo <= $level) {
    fail(409, 'conflict', "Chapter $chapterNo is already unlocked.", 'chapter');
}
if ($chapterNo !== $level + 1) {
    log_event('story_rejected', $uid, "asked=$chapterNo level=$level");
    fail(409, 'conflict', 'Chapters unlock in order. Chapter ' . ($level + 1) . ' comes next.', 'chapter');
}
$chapter = q('SELECT * FROM story_chapters WHERE chapter = ?', [$chapterNo])->fetch();
if (!$chapter) {
    fail(404, 'not_found', 'No such chapter.', 'chapter');
}
$session = q('SELECT * FROM game_sessions WHERE id = ? AND user_id = ?', [$sessionId, $uid])->fetch();
if (!$session) {
    fail(404, 'not_found', 'No such run for this player.', 'session_id');
}
$blocker = chapter_blocker($chapter, $session);
if ($blocker !== null) {
    fail(409, 'conflict', "That run does not unlock chapter $chapterNo: $blocker.", 'session_id');
}
$unlocked = try_unlock_next_chapter($uid, $sessionId);
if ($unlocked === null) {
    fail(409, 'conflict', 'Chapter was not unlocked.');
}
respond($unlocked);
