<?php
require_once __DIR__ . '/_shared.php';

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    handleOptions();
}

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    sendJson(['ok' => false, 'error' => 'Method Not Allowed'], 405);
}

$writable = is_dir(DATA_DIR) ? is_writable(DATA_DIR) : is_writable(dirname(DATA_DIR));
$defaultPw = defined('ADMIN_PASSWORD') && ADMIN_PASSWORD === 'BitteAendern123!';

sendJson([
    'ok' => true,
    'service' => 'Qualcord ChatFlames Webspace',
    'phpVersion' => PHP_VERSION,
    'storageWritable' => $writable,
    'adminConfigured' => defined('ADMIN_PASSWORD') && trim((string)ADMIN_PASSWORD) !== '',
    'usingDefaultPassword' => $defaultPw,
    'serverDay' => getTodayKey(),
    'serverTime' => round(microtime(true) * 1000),
]);
