<?php
// Connection settings. Nothing secret is stored in the repository.
//
// Values come from environment variables first (PUZZLE_DB_HOST, PUZZLE_DB_PORT, PUZZLE_DB_NAME,
// PUZZLE_DB_USER, PUZZLE_DB_PASS). On Codd, where Apache does not pass our shell environment
// to PHP, copy config.example.php to config.local.php (git-ignored, blocked by .htaccess)
// and fill in the course-assigned values there.

function app_config(): array
{
    static $config = null;
    if ($config !== null) {
        return $config;
    }

    $local = [];
    $localFile = __DIR__ . '/config.local.php';
    if (is_file($localFile)) {
        $loaded = require $localFile;
        if (is_array($loaded)) {
            $local = $loaded;
        }
    }

    $pick = function (string $key, $default = null) use ($local) {
        $env = getenv($key);
        if ($env !== false && $env !== '') {
            return $env;
        }
        return array_key_exists($key, $local) ? $local[$key] : $default;
    };

    $config = [
        'driver'           => $pick('PUZZLE_DB_DRIVER', 'mysql'),   // 'sqlite' is used only by tests/
        'host'             => $pick('PUZZLE_DB_HOST', 'localhost'),
        'port'             => (int) $pick('PUZZLE_DB_PORT', 3306),
        'name'             => $pick('PUZZLE_DB_NAME', ''),
        'user'             => $pick('PUZZLE_DB_USER', ''),
        'pass'             => $pick('PUZZLE_DB_PASS', ''),
        'sqlite_path'      => $pick('PUZZLE_DB_PATH', ''),
        // Lets a request ask for an app-scoped failure (X-Simulate header). Never touches Codd's
        // MySQL service itself: the API just refuses to open its own connection.
        'allow_simulation' => $pick('PUZZLE_ALLOW_SIMULATION', '1') === '1',
    ];
    return $config;
}
