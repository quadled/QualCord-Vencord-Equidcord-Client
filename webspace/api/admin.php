<?php
require_once __DIR__ . '/_shared.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method === 'OPTIONS') {
    handleOptions();
}

verifyAdmin();

if ($method === 'GET') {
    $store = loadStore();
    $pairs = [];
    foreach ($store['pairs'] as $key => $raw) {
        $parts = explode(':', (string)$key);
        $pairs[] = normalizeRecord($raw, $parts[0] ?? '', $parts[1] ?? '');
    }

    usort($pairs, function ($a, $b) {
        if ($b['streak'] !== $a['streak']) return $b['streak'] <=> $a['streak'];
        return $b['updatedAt'] <=> $a['updatedAt'];
    });

    sendJson([
        'ok' => true,
        'pairs' => $pairs,
        'serverDay' => getTodayKey(),
        'serverTime' => round(microtime(true) * 1000),
    ]);
}

if ($method === 'POST') {
    $body = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($body)) {
        sendJson(['ok' => false, 'error' => 'Ungueltiges JSON'], 400);
    }

    $action = (string)($body['action'] ?? 'set');
    $uA = trim((string)($body['user1Id'] ?? ''));
    $uB = trim((string)($body['user2Id'] ?? ''));
    if (!isValidSnowflake($uA) || !isValidSnowflake($uB) || $uA === $uB) {
        sendJson(['ok' => false, 'error' => 'Bitte zwei verschiedene gueltige Discord User-IDs eingeben.'], 400);
    }

    $pair = canonicalPair($uA, $uB);
    $key = $pair['key'];
    $user1Id = $pair['user1Id'];
    $user2Id = $pair['user2Id'];
    $firstIsA = $pair['firstIsA'];

    $result = withStoreLock(function (&$store, &$dirty) use ($action, $body, $key, $user1Id, $user2Id, $firstIsA) {
        $now = round(microtime(true) * 1000);

        if ($action === 'delete') {
            unset($store['pairs'][$key]);
            bumpUserRevisions($store, [$user1Id, $user2Id], $now);
            $dirty = true;
            return ['ok' => true, 'deleted' => true, 'key' => $key];
        }

        $rec = normalizeRecord($store['pairs'][$key] ?? null, $user1Id, $user2Id);

        $nA = is_string($body['user1Name'] ?? null) ? mb_substr(trim($body['user1Name']), 0, 64) : '';
        $nB = is_string($body['user2Name'] ?? null) ? mb_substr(trim($body['user2Name']), 0, 64) : '';
        if ($firstIsA) {
            if ($nA !== '') $rec['user1Name'] = $nA;
            if ($nB !== '') $rec['user2Name'] = $nB;
        } else {
            if ($nB !== '') $rec['user1Name'] = $nB;
            if ($nA !== '') $rec['user2Name'] = $nA;
        }

        $baseDay = isValidDay($body['day'] ?? null) ? $body['day'] : getTodayKey();
        $yesterday = shiftDay($baseDay, -1);
        $dayMode = ($body['dayMode'] ?? '') === 'yesterday' ? 'yesterday' : 'today';
        $targetDay = $dayMode === 'yesterday' ? $yesterday : $baseDay;

        if ($action === 'restore') {
            $addDays = max(0, intval($body['addDays'] ?? 0));
            $rec['streak'] = max(1, $rec['streak'] + $addDays);
            $rec['lastCompletedDay'] = $targetDay;
            if ($dayMode === 'today') {
                $rec['user1TodayDay'] = $baseDay;
                $rec['user2TodayDay'] = $baseDay;
            }
        } else {
            $targetStreak = max(1, min(99999, intval($body['streak'] ?? 1)));
            $rec['streak'] = $targetStreak;
            $rec['lastCompletedDay'] = $targetDay;
            if ($dayMode === 'today') {
                $rec['user1TodayDay'] = $baseDay;
                $rec['user2TodayDay'] = $baseDay;
            } else {
                $rec['user1TodayDay'] = $yesterday;
                $rec['user2TodayDay'] = $yesterday;
            }
        }

        $rec['lastActivityAt'] = $now;
        $rec['restoredByAdmin'] = true;
        $rec['updatedAt'] = $now;

        $store['pairs'][$key] = $rec;
        bumpUserRevisions($store, [$user1Id, $user2Id], $now);
        $dirty = true;

        return ['ok' => true, 'pair' => $rec];
    });

    sendJson($result);
}

sendJson(['ok' => false, 'error' => 'Method Not Allowed'], 405);
