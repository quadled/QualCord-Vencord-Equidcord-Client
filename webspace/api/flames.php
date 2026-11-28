<?php
require_once __DIR__ . '/_shared.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method === 'OPTIONS') {
    handleOptions();
}

if ($method === 'GET') {
    $userId = trim((string)($_GET['userId'] ?? ''));
    $clientRev = trim((string)($_GET['rev'] ?? ''));

    if (!isValidSnowflake($userId)) {
        sendJson(['ok' => false, 'error' => 'Ungueltige userId'], 400);
    }

    $store = loadStore();
    $currentRev = $store['revs'][$userId] ?? 'init';

    if ($clientRev !== '' && $clientRev === $currentRev) {
        sendJson([
            'ok' => true,
            'unchanged' => true,
            'rev' => $currentRev,
            'serverTime' => round(microtime(true) * 1000),
        ]);
    }

    $mine = [];
    foreach ($store['pairs'] as $key => $raw) {
        $parts = explode(':', (string)$key);
        $rec = normalizeRecord($raw, $parts[0] ?? '', $parts[1] ?? '');
        if ($rec['user1Id'] === $userId || $rec['user2Id'] === $userId) {
            $mine[] = toUserPerspective($rec, $userId);
        }
    }

    sendJson([
        'ok' => true,
        'unchanged' => false,
        'rev' => $currentRev,
        'flames' => $mine,
        'serverTime' => round(microtime(true) * 1000),
    ]);
}

if ($method === 'POST') {
    $body = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($body)) {
        sendJson(['ok' => false, 'error' => 'Ungueltiges JSON'], 400);
    }

    $userId = trim((string)($body['userId'] ?? ''));
    $targetId = trim((string)($body['targetId'] ?? ''));
    if (!isValidSnowflake($userId) || !isValidSnowflake($targetId) || $userId === $targetId) {
        sendJson(['ok' => false, 'error' => 'Ungueltige User-IDs'], 400);
    }

    $day = isValidDay($body['day'] ?? null) ? $body['day'] : getTodayKey();
    $prevDay = shiftDay($day, -1);
    $who = in_array($body['who'] ?? '', ['me', 'them', 'both'], true) ? $body['who'] : 'me';
    $source = ($body['source'] ?? '') === 'talk' ? 'talk' : 'message';
    $requireBoth = ($body['requireBothSides'] ?? true) !== false;

    $pair = canonicalPair($userId, $targetId);
    $key = $pair['key'];
    $user1Id = $pair['user1Id'];
    $user2Id = $pair['user2Id'];
    $firstIsA = $pair['firstIsA'];

    $userName = is_string($body['userName'] ?? null) ? mb_substr(trim($body['userName']), 0, 64) : '';
    $targetName = is_string($body['targetName'] ?? null) ? mb_substr(trim($body['targetName']), 0, 64) : '';

    $responsePayload = withStoreLock(function (&$store, &$dirty) use (
        $body, $key, $user1Id, $user2Id, $firstIsA, $userId, $day, $prevDay, $who, $source, $requireBoth, $userName, $targetName
    ) {
        $existing = $store['pairs'][$key] ?? null;
        $rec = normalizeRecord($existing, $user1Id, $user2Id);
        $changed = ($existing === null);
        $now = round(microtime(true) * 1000);

        // Initial migration seed from client cache (creates or upgrades non-admin record)
        if (($body['action'] ?? '') === 'seed') {
            $seedStreak = max(0, intval($body['streak'] ?? 0));
            $seedLastDay = isValidDay($body['lastCompletedDay'] ?? null) ? $body['lastCompletedDay'] : null;
            $seedMeToday = isValidDay($body['meTodayDay'] ?? null) ? $body['meTodayDay'] : null;
            $seedThemToday = isValidDay($body['themTodayDay'] ?? null) ? $body['themTodayDay'] : null;

            $canUpgrade = $existing === null
                || (!$rec['restoredByAdmin']
                    && $seedStreak > $rec['streak']
                    && strcmp((string)$seedLastDay, (string)$rec['lastCompletedDay']) >= 0);

            if ($canUpgrade) {
                if ($firstIsA) {
                    if ($userName !== '') $rec['user1Name'] = $userName;
                    if ($targetName !== '') $rec['user2Name'] = $targetName;
                    if ($seedMeToday !== null) $rec['user1TodayDay'] = $seedMeToday;
                    if ($seedThemToday !== null) $rec['user2TodayDay'] = $seedThemToday;
                } else {
                    if ($targetName !== '') $rec['user1Name'] = $targetName;
                    if ($userName !== '') $rec['user2Name'] = $userName;
                    if ($seedThemToday !== null) $rec['user1TodayDay'] = $seedThemToday;
                    if ($seedMeToday !== null) $rec['user2TodayDay'] = $seedMeToday;
                }
                $rec['streak'] = $seedStreak;
                $rec['lastCompletedDay'] = $seedLastDay;
                $rec['lastActivityAt'] = $now;
                $rec['lastSource'] = $source;
                $rec['updatedAt'] = $now;

                $store['pairs'][$key] = $rec;
                $rev = bumpUserRevisions($store, [$user1Id, $user2Id], $now);
                $dirty = true;

                return [
                    'ok' => true,
                    'rev' => $rev,
                    'flame' => toUserPerspective($rec, $userId),
                    'serverTime' => $now,
                ];
            }
        }

        if ($firstIsA) {
            if ($userName !== '' && $rec['user1Name'] !== $userName) { $rec['user1Name'] = $userName; $changed = true; }
            if ($targetName !== '' && $rec['user2Name'] !== $targetName) { $rec['user2Name'] = $targetName; $changed = true; }
        } else {
            if ($targetName !== '' && $rec['user1Name'] !== $targetName) { $rec['user1Name'] = $targetName; $changed = true; }
            if ($userName !== '' && $rec['user2Name'] !== $userName) { $rec['user2Name'] = $userName; $changed = true; }
        }

        if ($rec['lastCompletedDay'] && $rec['lastCompletedDay'] !== $day && strcmp($rec['lastCompletedDay'], $prevDay) < 0) {
            if ($rec['streak'] !== 0 || $rec['restoredByAdmin']) {
                $rec['streak'] = 0;
                $rec['restoredByAdmin'] = false;
                $changed = true;
            }
        }

        if ($requireBoth && !$rec['restoredByAdmin'] && $rec['lastCompletedDay'] === $day && $rec['streak'] === 1) {
            if (!($rec['user1TodayDay'] === $day && $rec['user2TodayDay'] === $day)) {
                $rec['streak'] = 0;
                $rec['lastCompletedDay'] = null;
                $changed = true;
            }
        }

        if ($who === 'both') {
            if ($rec['user1TodayDay'] !== $day) { $rec['user1TodayDay'] = $day; $changed = true; }
            if ($rec['user2TodayDay'] !== $day) { $rec['user2TodayDay'] = $day; $changed = true; }
        } elseif (($who === 'me' && $firstIsA) || ($who === 'them' && !$firstIsA)) {
            if ($rec['user1TodayDay'] !== $day) { $rec['user1TodayDay'] = $day; $changed = true; }
        } else {
            if ($rec['user2TodayDay'] !== $day) { $rec['user2TodayDay'] = $day; $changed = true; }
        }

        $now = round(microtime(true) * 1000);
        $completed = $requireBoth
            ? ($rec['user1TodayDay'] === $day && $rec['user2TodayDay'] === $day)
            : ($rec['user1TodayDay'] === $day || $rec['user2TodayDay'] === $day);

        if ($completed && $rec['lastCompletedDay'] !== $day) {
            $rec['streak'] = $rec['lastCompletedDay'] === $prevDay ? max(1, $rec['streak'] + 1) : 1;
            $rec['lastCompletedDay'] = $day;
            $rec['restoredByAdmin'] = false;
            $changed = true;
        }

        if (!$changed) {
            return [
                'ok' => true,
                'unchanged' => true,
                'rev' => $store['revs'][$userId] ?? 'init',
                'flame' => toUserPerspective($rec, $userId),
                'serverTime' => $now,
            ];
        }

        $rec['lastActivityAt'] = $now;
        $rec['lastSource'] = $source;
        $rec['updatedAt'] = $now;
        $store['pairs'][$key] = $rec;
        $rev = bumpUserRevisions($store, [$user1Id, $user2Id], $now);
        $dirty = true;

        return [
            'ok' => true,
            'rev' => $rev,
            'flame' => toUserPerspective($rec, $userId),
            'serverTime' => $now,
        ];
    });

    sendJson($responsePayload);
}

sendJson(['ok' => false, 'error' => 'Method Not Allowed'], 405);
