<?php
// POST api/preferences.php {theme_mode, show_numbers, reduce_motion, default_mode, default_size}
// Saves the signed-in player's preferences; the page reads them back from GET api/auth.php.
// Sound is never stored as "on": audio only starts from a click in the current visit.

require_once __DIR__ . '/lib.php';

require_method('POST');
$in = read_json();
require_csrf($in);
$uid = require_user();

$themeMode = field_enum($in, 'theme_mode', ['auto', 'day', 'night']);
if (!isset($in['show_numbers']) || !is_bool($in['show_numbers'])) {
    fail(422, 'validation', 'show_numbers must be true or false.', 'show_numbers');
}
if (!isset($in['reduce_motion']) || !is_bool($in['reduce_motion'])) {
    fail(422, 'validation', 'reduce_motion must be true or false.', 'reduce_motion');
}
$mode = field_enum($in, 'default_mode', PUZZLE_MODES);
$size = field_int($in, 'default_size', 3, 10);
if (!in_array($size, PUZZLE_SIZES, true)) {
    fail(422, 'validation', 'default_size must be 3, 4, 6, 8 or 10.', 'default_size');
}

q('UPDATE preferences SET theme_mode = ?, show_numbers = ?, reduce_motion = ?, default_mode = ?, default_size = ?, updated_at = ?
   WHERE user_id = ?',
    [$themeMode, $in['show_numbers'] ? 1 : 0, $in['reduce_motion'] ? 1 : 0, $mode, $size, now(), $uid]);

respond([
    'theme_mode'    => $themeMode,
    'show_numbers'  => $in['show_numbers'],
    'reduce_motion' => $in['reduce_motion'],
    'default_mode'  => $mode,
    'default_size'  => $size,
]);
