<?php
require_once __DIR__ . '/../config.php';

if (function_exists('date_default_timezone_set')) {
    @date_default_timezone_set(SERVER_TIMEZONE);
}

function sendCorsHeaders() {
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Admin-Password');
    header('Access-Control-Max-Age: 86400');
}

function handleOptions() {
    sendCorsHeaders();
    http_response_code(204);
    exit;
}

function sendJson($data, $status = 200) {
    sendCorsHeaders();
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function ensureDataDir() {
    if (!is_dir(DATA_DIR)) {
        @mkdir(DATA_DIR, 0755, true);
    }
    if (!is_dir(DATA_DIR) || !is_writable(DATA_DIR)) {
        sendJson([
            'ok' => false,
            'error' => 'Speicherordner data/ ist nicht beschreibbar. Bitte Rechte (755/775) pruefen.'
        ], 500);
    }
}

function getHeaderValue($name) {
    $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
    if (!empty($_SERVER[$key])) {
        return $_SERVER[$key];
    }
    if (function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) {
            if (strcasecmp($k, $name) === 0) {
                return $v;
            }
        }
    }
    return '';
}

function verifyAdmin() {
    $expected = defined('ADMIN_PASSWORD') ? trim((string)ADMIN_PASSWORD) : '';
    if ($expected === '') {
        sendJson(['ok' => false, 'error' => 'ADMIN_PASSWORD ist in config.php leer.'], 503);
    }

    $headerPass = trim((string)getHeaderValue('X-Admin-Password'));
    $authHeader = trim((string)getHeaderValue('Authorization'));
    $bearer = '';
    if (stripos($authHeader, 'Bearer ') === 0) {
        $bearer = trim(substr($authHeader, 7));
    }

    $provided = $headerPass !== '' ? $headerPass : $bearer;
    if ($provided === '' || !hash_equals($expected, $provided)) {
        sendJson(['ok' => false, 'error' => 'Falsches Admin-Passwort.'], 401);
    }
}

function isValidSnowflake($id) {
    return is_string($id) && preg_match('/^\d{15,22}$/', trim($id)) === 1;
}

function isValidDay($day) {
    return is_string($day) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $day) === 1;
}

function getTodayKey() {
    return date('Y-m-d');
}

function shiftDay($dayKey, $deltaDays) {
    if (!isValidDay($dayKey)) return $dayKey;
    $dt = DateTime::createFromFormat('!Y-m-d', $dayKey, new DateTimeZone('UTC'));
    if (!$dt) return $dayKey;
    $dt->modify(($deltaDays >= 0 ? '+' : '') . intval($deltaDays) . ' days');
    return $dt->format('Y-m-d');
}

function canonicalPair($a, $b) {
    $sa = trim((string)$a);
    $sb = trim((string)$b);
    if (strcmp($sa, $sb) <= 0) {
        return ['key' => $sa . ':' . $sb, 'user1Id' => $sa, 'user2Id' => $sb, 'firstIsA' => true];
    }
    return ['key' => $sb . ':' . $sa, 'user1Id' => $sb, 'user2Id' => $sa, 'firstIsA' => false];
}

function normalizeRecord($raw, $u1 = '', $u2 = '') {
    $r = is_array($raw) ? $raw : [];
    return [
        'user1Id' => (string)($r['user1Id'] ?? $u1),
        'user2Id' => (string)($r['user2Id'] ?? $u2),
        'user1Name' => is_string($r['user1Name'] ?? null) ? $r['user1Name'] : '',
        'user2Name' => is_string($r['user2Name'] ?? null) ? $r['user2Name'] : '',
        'streak' => max(0, intval($r['streak'] ?? 0)),
        'lastCompletedDay' => isValidDay($r['lastCompletedDay'] ?? null) ? $r['lastCompletedDay'] : null,
        'user1TodayDay' => isValidDay($r['user1TodayDay'] ?? null) ? $r['user1TodayDay'] : null,
        'user2TodayDay' => isValidDay($r['user2TodayDay'] ?? null) ? $r['user2TodayDay'] : null,
        'lastActivityAt' => intval($r['lastActivityAt'] ?? 0),
        'lastSource' => ($r['lastSource'] ?? '') === 'talk' ? 'talk' : 'message',
        'restoredByAdmin' => !empty($r['restoredByAdmin']),
        'updatedAt' => intval($r['updatedAt'] ?? (time() * 1000)),
    ];
}

function toUserPerspective($rec, $myId) {
    $iAmUser1 = $rec['user1Id'] === $myId;
    return [
        'otherId' => $iAmUser1 ? $rec['user2Id'] : $rec['user1Id'],
        'otherName' => $iAmUser1 ? $rec['user2Name'] : $rec['user1Name'],
        'streak' => $rec['streak'],
        'lastCompletedDay' => $rec['lastCompletedDay'],
        'meTodayDay' => $iAmUser1 ? $rec['user1TodayDay'] : $rec['user2TodayDay'],
        'themTodayDay' => $iAmUser1 ? $rec['user2TodayDay'] : $rec['user1TodayDay'],
        'lastActivityAt' => $rec['lastActivityAt'],
        'lastSource' => $rec['lastSource'],
        'restoredByAdmin' => $rec['restoredByAdmin'],
        'updatedAt' => $rec['updatedAt'],
    ];
}

function loadStore() {
    ensureDataDir();
    $file = DATA_DIR . '/flames.json';
    if (!file_exists($file)) {
        return ['pairs' => [], 'revs' => []];
    }
    $fp = fopen($file, 'rb');
    if (!$fp) return ['pairs' => [], 'revs' => []];
    flock($fp, LOCK_SH);
    $raw = stream_get_contents($fp);
    flock($fp, LOCK_UN);
    fclose($fp);

    $decoded = json_decode((string)$raw, true);
    if (!is_array($decoded)) return ['pairs' => [], 'revs' => []];
    return [
        'pairs' => is_array($decoded['pairs'] ?? null) ? $decoded['pairs'] : [],
        'revs' => is_array($decoded['revs'] ?? null) ? $decoded['revs'] : [],
    ];
}

function withStoreLock(callable $callback) {
    ensureDataDir();
    $file = DATA_DIR . '/flames.json';
    $fp = fopen($file, 'c+b');
    if (!$fp) {
        sendJson(['ok' => false, 'error' => 'Konnte flames.json nicht oeffnen.'], 500);
    }
    flock($fp, LOCK_EX);
    rewind($fp);
    $raw = stream_get_contents($fp);
    $decoded = json_decode((string)$raw, true);
    $store = [
        'pairs' => is_array($decoded['pairs'] ?? null) ? $decoded['pairs'] : [],
        'revs' => is_array($decoded['revs'] ?? null) ? $decoded['revs'] : [],
    ];

    $dirty = false;
    $result = $callback($store, $dirty);

    if ($dirty) {
        rewind($fp);
        ftruncate($fp, 0);
        fwrite($fp, json_encode($store, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
        fflush($fp);
    }

    flock($fp, LOCK_UN);
    fclose($fp);
    return $result;
}

function bumpUserRevisions(&$store, $userIds, $revMs) {
    $revStr = (string)$revMs;
    foreach (array_unique(array_filter($userIds)) as $uid) {
        $store['revs'][(string)$uid] = $revStr;
    }
    return $revStr;
}
