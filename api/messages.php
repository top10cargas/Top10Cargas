<?php
require_once __DIR__ . '/config.php';

$method = strtoupper($_GET['_method'] ?? $_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'] ?? $_SERVER['REQUEST_METHOD']);
$action = $_GET['action'] ?? '';
$input = getJsonInput();
$pdo = getPdoConnection();

if ($pdo) {
    if ($action === 'read' && ($method === 'PUT' || $method === 'POST')) {
        $recipientId = $input['recipientId'] ?? '';
        $senderId = $input['senderId'] ?? '';
        if (!$recipientId || !$senderId) {
            sendResponse(['error' => 'recipientId e senderId são obrigatórios.'], 400);
        }
        $stmt = $pdo->prepare('UPDATE messages SET `read` = 1 WHERE recipient_id = ? AND sender_id = ?');
        $stmt->execute([$recipientId, $senderId]);
        sendResponse(['success' => true]);
    }

    if ($method === 'GET') {
        $u1 = $_GET['user1'] ?? null;
        $u2 = $_GET['user2'] ?? null;
        $rows = $pdo->query('SELECT * FROM messages ORDER BY timestamp ASC')->fetchAll();
        $messages = array_map('mapMessageRow', $rows);
        if ($u1 && $u2) {
            $messages = array_values(array_filter($messages, function($m) use ($u1, $u2) {
                return ($m['senderId'] === $u1 && $m['recipientId'] === $u2) || ($m['senderId'] === $u2 && $m['recipientId'] === $u1);
            }));
        }
        sendResponse(['success' => true, 'messages' => $messages]);
    }

    if ($method === 'POST') {
        $text = trim($input['text'] ?? '');
        if (empty($text)) {
            sendResponse(['error' => 'A mensagem não pode ser vazia.'], 400);
        }
        $newMsg = [
            'id' => $input['id'] ?? ('msg_' . time() . '_' . rand(100, 999)),
            'senderId' => $input['senderId'] ?? 'user_admin_top10',
            'senderName' => $input['senderName'] ?? 'Top 10 Cargas',
            'senderRole' => $input['senderRole'] ?? 'admin',
            'recipientId' => $input['recipientId'] ?? 'user_admin_top10',
            'text' => $text,
            'timestamp' => $input['timestamp'] ?? date('c'),
            'read' => !empty($input['read'])
        ];
        $stmt = $pdo->prepare('INSERT IGNORE INTO messages (id, sender_id, sender_name, sender_role, recipient_id, text, timestamp, `read`) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        $stmt->execute([
            $newMsg['id'],
            $newMsg['senderId'],
            $newMsg['senderName'],
            $newMsg['senderRole'],
            $newMsg['recipientId'],
            $newMsg['text'],
            $newMsg['timestamp'],
            $newMsg['read'] ? 1 : 0
        ]);
        sendResponse(['success' => true, 'message' => $newMsg], 201);
    }

    sendResponse(['error' => 'Método não suportado.'], 405);
}

$messages = readJsonFile(MESSAGES_FILE, []);

if ($method === 'GET') {
    $u1 = $_GET['user1'] ?? null;
    $u2 = $_GET['user2'] ?? null;

    if ($u1 && $u2) {
        $filtered = array_values(array_filter($messages, function($m) use ($u1, $u2) {
            $sender = $m['senderId'] ?? '';
            $recipient = $m['recipientId'] ?? '';
            return ($sender === $u1 && $recipient === $u2) || ($sender === $u2 && $recipient === $u1);
        }));
        sendResponse(['success' => true, 'messages' => $filtered]);
    }

    sendResponse(['success' => true, 'messages' => $messages]);
}

if ($method === 'POST') {
    $text = trim($input['text'] ?? '');
    if (empty($text)) {
        sendResponse(['error' => 'A mensagem não pode ser vazia.'], 400);
    }

    $newMsg = [
        'id' => 'msg_' . time() . '_' . rand(100, 999),
        'senderId' => $input['senderId'] ?? 'user_admin_top10',
        'senderName' => $input['senderName'] ?? 'Top 10 Cargas',
        'senderRole' => $input['senderRole'] ?? 'admin',
        'recipientId' => $input['recipientId'] ?? 'user_admin_top10',
        'text' => $text,
        'timestamp' => date('c'),
        'read' => false
    ];

    $messages[] = $newMsg;
    writeJsonFile(MESSAGES_FILE, $messages);
    sendResponse(['success' => true, 'message' => $newMsg], 201);
}

sendResponse(['error' => 'Método não suportado.'], 405);
