<?php
// Copy to config.local.php on the server and fill in. Don't commit it.
return [
    'PUZZLE_DB_HOST' => 'localhost',
    'PUZZLE_DB_PORT' => '3306',
    'PUZZLE_DB_NAME' => 'your_assigned_database',
    'PUZZLE_DB_USER' => 'your_codd_mysql_user',
    'PUZZLE_DB_PASS' => 'your_codd_mysql_password',
    // '0' disables ?simulate=db-down
    'PUZZLE_ALLOW_SIMULATION' => '1',
];
