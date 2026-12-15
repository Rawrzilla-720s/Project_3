<?php
// Copy to config.local.php on the server and fill in your course-assigned Codd values.
// config.local.php is git-ignored and denied by api/.htaccess. Never commit real values.
return [
    'PUZZLE_DB_HOST' => 'localhost',
    'PUZZLE_DB_PORT' => '3306',
    'PUZZLE_DB_NAME' => 'your_assigned_database',
    'PUZZLE_DB_USER' => 'your_codd_mysql_user',
    'PUZZLE_DB_PASS' => 'your_codd_mysql_password',
    // '0' turns off the X-Simulate failure header used in the F1 demo.
    'PUZZLE_ALLOW_SIMULATION' => '1',
];
