<?php
// DB settings: environment variables first, then config.local.php (not in git).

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
        // X-Simulate: db-down makes this request skip the DB (testing only)
        'allow_simulation' => $pick('PUZZLE_ALLOW_SIMULATION', '1') === '1',
    ];
    return $config;
}
