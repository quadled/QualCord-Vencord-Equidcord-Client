<?php
require_once __DIR__ . '/_shared.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method === 'OPTIONS') {
    handleOptions();
}

function withSoundboardLock(callable $callback) {
    ensureDataDir();
    $file = DATA_DIR . '/soundboard.json';
    $fp = fopen($file, 'c+b');
    if (!$fp) {
        sendJson(['ok' => false, 'error' => 'Konnte soundboard.json nicht oeffnen.'], 500);
    }
    flock($fp, LOCK_EX);
    rewind($fp);
    $raw = stream_get_contents($fp);
    $decoded = json_decode((string)$raw, true);
    $now = round(microtime(true) * 1000);

    $events = [];
    if (is_array($decoded['events'] ?? null)) {
        foreach ($decoded['events'] as $ev) {
            if (!is_array($ev)) continue;
            $ts = intval($ev['ts'] ?? 0);
            if ($ts > 0 && ($now - $ts) <= 25000) {
                $events[] = $ev;
            }
        }
    }

    $state = [
        'nextSeq' => max(1, intval($decoded['nextSeq'] ?? 1)),
        'events' => $events,
    ];

    $dirty = count($events) !== count(is_array($decoded['events'] ?? null) ? $decoded['events'] : []);
    $result = $callback($state, $dirty, $now);

    if ($dirty) {
        rewind($fp);
        ftruncate($fp, 0);
        fwrite($fp, json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        fflush($fp);
    }

    flock($fp, LOCK_UN);
    fclose($fp);
    return $result;
}

if ($method === 'GET') {
    $channelId = trim((string)($_GET['channelId'] ?? ''));
    $after = max(0, intval($_GET['after'] ?? 0));

    if (!isValidSnowflake($channelId)) {
        sendJson(['ok' => false, 'error' => 'Ungueltige channelId'], 400);
    }

    $res = withSoundboardLock(function (&$state) use ($channelId, $after) {
        $latestSeq = max(0, intval($state['nextSeq']) - 1);
        if ($after <= 0) {
            return [
                'ok' => true,
                'seq' => $latestSeq,
                'events' => [],
            ];
        }

        $matching = [];
        foreach ($state['events'] as $ev) {
            if (($ev['channelId'] ?? '') === $channelId && intval($ev['seq'] ?? 0) > $after) {
                $matching[] = $ev;
            }
        }

        return [
            'ok' => true,
            'seq' => $latestSeq,
            'events' => $matching,
        ];
    });

    sendJson($res);
}

if ($method === 'POST') {
    $rawBody = (string)file_get_contents('php://input');
    if (strlen($rawBody) > 2300000) {
        sendJson(['ok' => false, 'error' => 'Audio-Payload zu gross (max 1.5 MB).'], 413);
    }

    $body = json_decode($rawBody, true);
    if (!is_array($body)) {
        sendJson(['ok' => false, 'error' => 'Ungueltiges JSON'], 400);
    }

    $action = ($body['action'] ?? '') === 'stop' ? 'stop' : 'play';
    $channelId = trim((string)($body['channelId'] ?? ''));
    $senderId = trim((string)($body['senderId'] ?? ''));
    $senderName = is_string($body['senderName'] ?? null) ? mb_substr(trim($body['senderName']), 0, 48) : 'ZenCord User';

    if (!isValidSnowflake($channelId) || !isValidSnowflake($senderId)) {
        sendJson(['ok' => false, 'error' => 'Ungueltige IDs'], 400);
    }

    $soundId = is_string($body['soundId'] ?? null) ? mb_substr(trim($body['soundId']), 0, 128) : '';
    $soundName = is_string($body['soundName'] ?? null) ? mb_substr(trim($body['soundName']), 0, 96) : 'Sound';
    $soundUrl = is_string($body['soundUrl'] ?? null) ? trim($body['soundUrl']) : '';
    $mimeType = is_string($body['mimeType'] ?? null) ? trim($body['mimeType']) : 'audio/mpeg';
    $audioBase64 = is_string($body['audioBase64'] ?? null) ? trim($body['audioBase64']) : '';
    $volume = max(0, min(200, intval($body['volume'] ?? 100)));

    if ($action === 'play') {
        $hasValidUrl = $soundUrl !== '' && preg_match('/^https?:\/\/.+/i', $soundUrl) === 1;
        $hasValidAudio = $audioBase64 !== '' && strlen($audioBase64) <= 2100000;
        if (!$hasValidUrl && !$hasValidAudio) {
            sendJson(['ok' => false, 'error' => 'Keine gueltige Sound-Quelle angegeben.'], 400);
        }
    }

    $res = withSoundboardLock(function (&$state, &$dirty, $now) use (
        $action, $channelId, $senderId, $senderName, $soundId, $soundName, $soundUrl, $mimeType, $audioBase64, $volume
    ) {
        $seq = intval($state['nextSeq']);
        $state['nextSeq'] = $seq + 1;

        $state['events'][] = [
            'seq' => $seq,
            'ts' => $now,
            'action' => $action,
            'channelId' => $channelId,
            'senderId' => $senderId,
            'senderName' => $senderName,
            'soundId' => $soundId,
            'soundName' => $soundName,
            'soundUrl' => $soundUrl,
            'mimeType' => $mimeType,
            'audioBase64' => $audioBase64,
            'volume' => $volume,
        ];

        if (count($state['events']) > 40) {
            $state['events'] = array_slice($state['events'], -40);
        }

        $dirty = true;
        return ['ok' => true, 'seq' => $seq];
    });

    sendJson($res);
}

sendJson(['ok' => false, 'error' => 'Methode nicht unterstuetzt'], 405);
