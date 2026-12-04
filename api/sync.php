<?php
require_once __DIR__ . '/config.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    sendResponse(['error' => 'Método não suportado.'], 405);
}

global $ADMIN_CREDENTIALS;
$adminEmail = strtolower($ADMIN_CREDENTIALS['email']);
$pdo = getPdoConnection();

if ($pdo) {
    $stmtU = $pdo->prepare('SELECT * FROM users WHERE LOWER(email) != ? ORDER BY created_at DESC');
    $stmtU->execute([$adminEmail]);
    $users = array_map('mapUserRow', $stmtU->fetchAll());

    $stmtQ = $pdo->query('SELECT * FROM quotes ORDER BY created_at DESC');
    $quotes = array_map('mapQuoteRow', $stmtQ->fetchAll());

    $stmtM = $pdo->query('SELECT * FROM messages ORDER BY timestamp ASC');
    $messages = array_map('mapMessageRow', $stmtM->fetchAll());

    sendResponse([
        'success' => true,
        'database' => 'MySQL (InfinityFree)',
        'timestamp' => date('c'),
        'users' => $users,
        'quotes' => $quotes,
        'messages' => $messages
    ]);
}

$users = array_values(array_filter(readJsonFile(USERS_FILE, []), function($u) use ($adminEmail) {
    return isset($u['email']) && strtolower($u['email']) !== $adminEmail;
}));
$quotes = readJsonFile(QUOTES_FILE, []);
$messages = readJsonFile(MESSAGES_FILE, []);

sendResponse([
    'success' => true,
    'database' => 'JSON Local',
    'timestamp' => date('c'),
    'users' => $users,
    'quotes' => $quotes,
    'messages' => $messages
]);
