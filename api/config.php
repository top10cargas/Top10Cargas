<?php
/**
 * TOP10 CARGAS - Configuração e Utilidades do Servidor API
 * Permite acesso CORS de qualquer dispositivo (Desktop, Mobile, Tablet)
 */

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With');
header('Content-Type: application/json; charset=UTF-8');

// Responder requisições OPTIONS (pre-flight do navegador)
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit();
}

if (file_exists(__DIR__ . '/db_config.php')) {
    require_once __DIR__ . '/db_config.php';
}

/**
 * Retorna conexão PDO MySQL se configurada em db_config.php; caso contrário null (fallback JSON)
 */
function getPdoConnection() {
    static $pdo = false;
    if ($pdo !== false) return $pdo;

    if (!defined('DB_HOST') || !DB_HOST || strpos(DB_HOST, 'COLE_AQUI') === 0 || !defined('DB_NAME') || strpos(DB_NAME, 'COLE_AQUI') === 0) {
        $pdo = null;
        return null;
    }

    try {
        $dsn = 'mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=' . (defined('DB_CHARSET') ? DB_CHARSET : 'utf8mb4');
        $pdo = new PDO($dsn, DB_USER, DB_PASS, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false
        ]);
        return $pdo;
    } catch (Throwable $e) {
        sendResponse(['error' => 'Erro ao conectar ao MySQL: ' . $e->getMessage()], 500);
    }
}

function mapUserRow($row) {
    if (!$row) return null;
    return [
        'id' => $row['id'],
        'name' => $row['name'] ?? '',
        'email' => $row['email'] ?? '',
        'password' => $row['password'] ?? '',
        'phone' => $row['phone'] ?? '',
        'company' => $row['company'] ?? '',
        'cpfCnpj' => $row['cpf_cnpj'] ?? '',
        'role' => $row['role'] ?? 'client',
        'avatar' => $row['avatar'] ?? '',
        'createdAt' => $row['created_at'] ?? '',
        'updatedAt' => $row['updated_at'] ?? ''
    ];
}

function mapQuoteRow($row) {
    if (!$row) return null;
    $dims = json_decode($row['dimensions_json'] ?? '', true);
    if (!is_array($dims)) $dims = ['length' => 0, 'width' => 0, 'height' => 0, 'volumeCm3' => 0];
    $proposal = !empty($row['proposal_json']) ? json_decode($row['proposal_json'], true) : null;
    $history = json_decode($row['history_json'] ?? '', true);
    if (!is_array($history)) $history = [];

    return [
        'id' => $row['id'],
        'clientId' => $row['client_id'],
        'clientName' => $row['client_name'],
        'clientEmail' => $row['client_email'] ?? '',
        'clientPhone' => $row['client_phone'] ?? '',
        'createdAt' => $row['created_at'],
        'updatedAt' => $row['updated_at'],
        'modality' => $row['modality'] ?? 'rodoviario',
        'dimensions' => $dims,
        'weight' => floatval($row['weight'] ?? 0),
        'packageImage' => $row['package_image'] ?: null,
        'origin' => $row['origin'] ?? '',
        'destination' => $row['destination'] ?? '',
        'packageCount' => intval($row['package_count'] ?? 1),
        'description' => $row['description'] ?? '',
        'isFragile' => !empty($row['is_fragile']),
        'declaredValue' => floatval($row['declared_value'] ?? 0),
        'status' => $row['status'] ?? 'PENDIENTE_ANALISIS',
        'deliveryStage' => $row['delivery_stage'] ?? 'cotacao',
        'proposal' => $proposal,
        'history' => $history,
        'clientDecisionDate' => $row['client_decision_date'] ?: null,
        'clientNotes' => $row['client_notes'] ?: null,
        'denialReason' => $row['denial_reason'] ?: null,
        'reanalysisNotes' => $row['reanalysis_notes'] ?: null,
        'completedAt' => $row['completed_at'] ?: null
    ];
}

function mapMessageRow($row) {
    if (!$row) return null;
    return [
        'id' => $row['id'],
        'senderId' => $row['sender_id'],
        'senderName' => $row['sender_name'],
        'senderRole' => $row['sender_role'] ?? 'client',
        'recipientId' => $row['recipient_id'],
        'text' => $row['text'],
        'timestamp' => $row['timestamp'],
        'read' => !empty($row['read'])
    ];
}

function upsertUserMySql(PDO $pdo, array $userData, $adminEmail) {
    $cleanEmail = trim(strtolower($userData['email'] ?? ''));
    if (!$cleanEmail || $cleanEmail === strtolower($adminEmail)) return null;

    $now = date('c');
    $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(email) = ? OR id = ? LIMIT 1');
    $stmt->execute([$cleanEmail, $userData['id'] ?? '']);
    $existing = $stmt->fetch();

    if ($existing) {
        $nextName = !empty(trim($userData['name'] ?? '')) ? trim($userData['name']) : $existing['name'];
        $nextPass = !empty(trim($userData['password'] ?? '')) ? trim($userData['password']) : $existing['password'];
        $nextPhone = !empty(trim($userData['phone'] ?? '')) ? trim($userData['phone']) : $existing['phone'];
        $nextCompany = !empty(trim($userData['company'] ?? '')) ? trim($userData['company']) : $existing['company'];
        $nextCpf = !empty(trim($userData['cpfCnpj'] ?? '')) ? trim($userData['cpfCnpj']) : $existing['cpf_cnpj'];
        $nextRole = !empty($userData['role']) ? $userData['role'] : $existing['role'];
        $nextAvatar = !empty($userData['avatar']) ? $userData['avatar'] : $existing['avatar'];

        $upd = $pdo->prepare('UPDATE users SET name=?, password=?, phone=?, company=?, cpf_cnpj=?, role=?, avatar=?, updated_at=? WHERE id=?');
        $upd->execute([$nextName, $nextPass, $nextPhone, $nextCompany, $nextCpf, $nextRole, $nextAvatar, $now, $existing['id']]);

        $sel = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $sel->execute([$existing['id']]);
        return ['user' => mapUserRow($sel->fetch()), 'created' => false, 'updated' => true];
    }

    $rawId = $userData['id'] ?? '';
    $newId = ($rawId && strpos($rawId, 'guest_') !== 0) ? $rawId : ('user_cli_' . time() . '_' . rand(100, 999));
    $cleanName = trim($userData['name'] ?? '') ?: explode('@', $cleanEmail)[0];
    $password = trim($userData['password'] ?? '') ?: ('cli' . rand(1000, 9999));
    $phone = trim($userData['phone'] ?? '');
    $company = trim($userData['company'] ?? '');
    $cpfCnpj = trim($userData['cpfCnpj'] ?? '');
    $role = (($userData['role'] ?? 'client') === 'admin') ? 'admin' : 'client';
    $avatar = !empty($userData['avatar']) ? $userData['avatar'] : ('https://api.dicebear.com/7.x/initials/svg?seed=' . urlencode($cleanName));
    $createdAt = $userData['createdAt'] ?? $now;

    $ins = $pdo->prepare('INSERT INTO users (id, name, email, password, phone, company, cpf_cnpj, role, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name), phone=COALESCE(NULLIF(VALUES(phone), ""), phone), updated_at=VALUES(updated_at)');
    $ins->execute([$newId, $cleanName, $cleanEmail, $password, $phone, $company, $cpfCnpj, $role, $avatar, $createdAt, $now]);

    $sel = $pdo->prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1');
    $sel->execute([$cleanEmail]);
    return ['user' => mapUserRow($sel->fetch()), 'created' => true, 'updated' => false];
}

// Diretório de armazenamento persistente no servidor
$DATA_DIR = __DIR__ . '/data';
if (!file_exists($DATA_DIR)) {
    mkdir($DATA_DIR, 0755, true);
    // Cria proteção para impedir download direto dos arquivos JSON via navegador
    file_put_contents($DATA_DIR . '/.htaccess', "Deny from all\n");
    file_put_contents($DATA_DIR . '/index.html', "");
}

define('USERS_FILE', $DATA_DIR . '/users.json');
define('QUOTES_FILE', $DATA_DIR . '/quotes.json');
define('MESSAGES_FILE', $DATA_DIR . '/messages.json');
define('ADMIN_PHONES_FILE', $DATA_DIR . '/admin_phones.json');

// Credenciais oficiais do administrador
$ADMIN_CREDENTIALS = [
    'email' => 'top10cargas@hotmail.com',
    'password' => 'Caxias844$',
    'name' => 'Top 10 Cargas Brasil',
    'company' => 'Top 10 Cargas & Logística Nacional'
];

/**
 * Lê dados de um arquivo JSON
 */
function readJsonFile($filePath, $default = []) {
    if (!file_exists($filePath)) {
        return $default;
    }
    $content = file_get_contents($filePath);
    $data = json_decode($content, true);
    return is_array($data) ? $data : $default;
}

/**
 * Escreve dados em um arquivo JSON com lock exclusivo
 */
function writeJsonFile($filePath, $data) {
    $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    return file_put_contents($filePath, $json, LOCK_EX);
}

/**
 * Obtém corpo da requisição JSON (payload)
 */
function getJsonInput() {
    $input = file_get_contents('php://input');
    $data = json_decode($input, true);
    return is_array($data) ? $data : [];
}

/**
 * Envia resposta JSON com código HTTP
 */
function sendResponse($data, $statusCode = 200) {
    http_response_code($statusCode);
    $flags = JSON_UNESCAPED_UNICODE;
    if (defined('JSON_INVALID_UTF8_SUBSTITUTE')) {
        $flags |= JSON_INVALID_UTF8_SUBSTITUTE;
    }
    $json = json_encode($data, $flags);
    if ($json === false) {
        $json = json_encode(['error' => 'Erro ao codificar JSON: ' . json_last_error_msg()]);
        http_response_code(500);
    }
    echo $json;
    exit();
}

/**
 * Inicializa dados padrão caso o servidor seja novo
 */
function initializeDefaultDataIfNeeded() {
    global $ADMIN_CREDENTIALS;

    // Usuários padrão
    if (!file_exists(USERS_FILE)) {
        $defaultUsers = [
            [
                'id' => 'user_admin_top10',
                'name' => $ADMIN_CREDENTIALS['name'],
                'email' => $ADMIN_CREDENTIALS['email'],
                'password' => $ADMIN_CREDENTIALS['password'],
                'phone' => '+55 11 3200-4000',
                'company' => $ADMIN_CREDENTIALS['company'],
                'role' => 'admin',
                'avatar' => 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
                'createdAt' => date('c')
            ],
            [
                'id' => 'user_client_demo',
                'name' => 'Lucas Silveira',
                'email' => 'lucas@empresa.com.br',
                'password' => 'demo',
                'phone' => '+55 11 98765-4321',
                'company' => 'Silveira Distribuição & Comércio Ltda',
                'role' => 'client',
                'avatar' => 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=150&q=80',
                'createdAt' => date('c')
            ]
        ];
        writeJsonFile(USERS_FILE, $defaultUsers);
    }

    // Cotações padrão
    if (!file_exists(QUOTES_FILE)) {
        $defaultQuotes = [
            [
                'id' => 'COT-8921',
                'clientId' => 'user_client_demo',
                'clientName' => 'Lucas Silveira',
                'clientEmail' => 'lucas@empresa.com.br',
                'clientPhone' => '+55 11 98765-4321',
                'createdAt' => date('c', time() - 7200),
                'modality' => 'rodoviario',
                'dimensions' => [
                    'length' => 45,
                    'width' => 35,
                    'height' => 30,
                    'volumeCm3' => 47250
                ],
                'weight' => 14.5,
                'packageImage' => 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=400&q=80',
                'origin' => 'São Paulo / SP - Região Central',
                'destination' => 'Curitiba / PR - Distrito Industrial',
                'packageCount' => 2,
                'description' => 'Peças e insumos industriais embalados em caixa de papelão reforçada',
                'isFragile' => true,
                'declaredValue' => 1800,
                'status' => 'PENDIENTE_ANALISIS',
                'deliveryStage' => 'cotacao',
                'proposal' => null,
                'history' => [
                    [
                        'date' => date('c', time() - 7200),
                        'action' => 'Solicitação criada',
                        'user' => 'Lucas Silveira',
                        'note' => 'Cotação de envio sujeita a análise'
                    ]
                ]
            ]
        ];
        writeJsonFile(QUOTES_FILE, $defaultQuotes);
    }

    // Mensagens padrão
    if (!file_exists(MESSAGES_FILE)) {
        $defaultMessages = [
            [
                'id' => 'msg_1',
                'senderId' => 'user_admin_top10',
                'senderName' => 'Top 10 Cargas (Suporte)',
                'senderRole' => 'admin',
                'recipientId' => 'user_client_demo',
                'text' => 'Olá! Seja bem-vindo à Top10 Cargas. Em que podemos ajudar com sua cotação ou entrega hoje?',
                'timestamp' => date('c', time() - 14400),
                'read' => true
            ]
        ];
        writeJsonFile(MESSAGES_FILE, $defaultMessages);
    }
}

// Inicializar dados JSON apenas quando MySQL não estiver configurado
if (!getPdoConnection()) {
    initializeDefaultDataIfNeeded();
}
