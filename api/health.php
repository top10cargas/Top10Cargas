<?php
require_once __DIR__ . '/config.php';

global $ADMIN_CREDENTIALS;
$adminEmail = strtolower($ADMIN_CREDENTIALS['email']);
$pdo = getPdoConnection();

if ($pdo) {
    $stmtU = $pdo->prepare('SELECT COUNT(*) AS cnt FROM users WHERE LOWER(email) != ?');
    $stmtU->execute([$adminEmail]);
    $uCount = intval($stmtU->fetch()['cnt'] ?? 0);

    $qCount = intval($pdo->query('SELECT COUNT(*) AS cnt FROM quotes')->fetch()['cnt'] ?? 0);
    $mCount = intval($pdo->query('SELECT COUNT(*) AS cnt FROM messages')->fetch()['cnt'] ?? 0);

    sendResponse([
        'status' => 'online',
        'server' => 'Top10 Cargas InfinityFree PHP + MySQL',
        'database' => 'MySQL (InfinityFree)',
        'version' => '2.0.0',
        'timestamp' => date('c'),
        'stats' => [
            'users_count' => $uCount,
            'quotes_count' => $qCount,
            'messages_count' => $mCount
        ]
    ]);
}

$users = readJsonFile(USERS_FILE, []);
$quotes = readJsonFile(QUOTES_FILE, []);

sendResponse([
    'status' => 'online',
    'server' => 'Top10 Cargas Backend API',
    'database' => 'JSON Local',
    'version' => '1.0.0',
    'timestamp' => date('c'),
    'stats' => [
        'users_count' => count($users),
        'quotes_count' => count($quotes)
    ]
]);
