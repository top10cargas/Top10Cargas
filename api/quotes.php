<?php
require_once __DIR__ . '/config.php';

$method = strtoupper($_GET['_method'] ?? $_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'] ?? $_SERVER['REQUEST_METHOD']);
$input = getJsonInput();
$pdo = getPdoConnection();

if ($pdo) {
    global $ADMIN_CREDENTIALS;
    $adminEmail = strtolower($ADMIN_CREDENTIALS['email']);

    if ($method === 'GET') {
        $id = $_GET['id'] ?? null;
        if ($id) {
            $stmt = $pdo->prepare('SELECT * FROM quotes WHERE id = ? LIMIT 1');
            $stmt->execute([$id]);
            $row = $stmt->fetch();
            if (!$row) sendResponse(['error' => 'Cotação não encontrada.'], 404);
            sendResponse(['success' => true, 'quote' => mapQuoteRow($row)]);
        }

        $clientId = $_GET['clientId'] ?? null;
        $status = $_GET['status'] ?? null;
        $rows = $pdo->query('SELECT * FROM quotes ORDER BY created_at DESC')->fetchAll();
        $list = array_map('mapQuoteRow', $rows);
        if ($clientId) $list = array_values(array_filter($list, fn($q) => $q['clientId'] === $clientId));
        if ($status && $status !== 'ALL') $list = array_values(array_filter($list, fn($q) => $q['status'] === $status));
        sendResponse(['success' => true, 'total' => count($list), 'quotes' => $list]);
    }

    if ($method === 'POST') {
        $now = date('c');
        $quoteId = $input['id'] ?? ('COT-' . rand(1000, 9999));
        $cleanEmail = trim(strtolower($input['clientEmail'] ?? $input['contactEmail'] ?? ''));
        $cleanName = trim($input['clientName'] ?? $input['contactName'] ?? '');
        $cleanPhone = trim($input['clientPhone'] ?? $input['contactPhone'] ?? '');

        $clientId = $input['clientId'] ?? null;
        if ($cleanEmail && $cleanEmail !== $adminEmail) {
            $uRes = upsertUserMySql($pdo, [
                'id' => ($clientId && strpos($clientId, 'guest_') !== 0) ? $clientId : null,
                'name' => $cleanName ?: $cleanEmail,
                'email' => $cleanEmail,
                'phone' => $cleanPhone,
                'role' => 'client'
            ], $adminEmail);
            if ($uRes && !empty($uRes['user']['id'])) {
                $clientId = $uRes['user']['id'];
            }
        }
        if (!$clientId) $clientId = 'guest_' . time() . '_' . rand(100, 999);

        $dims = $input['dimensions'] ?? null;
        if (!is_array($dims)) {
            $l = floatval($input['length'] ?? 0);
            $w = floatval($input['width'] ?? 0);
            $h = floatval($input['height'] ?? 0);
            $dims = ['length' => $l, 'width' => $w, 'height' => $h, 'volumeCm3' => $l * $w * $h];
        }
        $history = (isset($input['history']) && is_array($input['history'])) ? $input['history'] : [[
            'date' => $now,
            'action' => 'Solicitação criada no Servidor',
            'user' => $cleanName ?: 'Cliente',
            'note' => 'Cotação de envio sujeita a análise'
        ]];

        $sql = 'INSERT INTO quotes (
            id, client_id, client_name, client_email, client_phone,
            created_at, updated_at, modality, dimensions_json, weight,
            package_image, origin, destination, package_count, description,
            is_fragile, declared_value, status, delivery_stage, proposal_json,
            history_json, client_decision_date, client_notes, denial_reason,
            reanalysis_notes, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            client_id=VALUES(client_id), client_name=VALUES(client_name), client_email=VALUES(client_email),
            client_phone=VALUES(client_phone), updated_at=VALUES(updated_at), modality=VALUES(modality),
            dimensions_json=VALUES(dimensions_json), weight=VALUES(weight),
            package_image=COALESCE(VALUES(package_image), package_image),
            origin=VALUES(origin), destination=VALUES(destination), package_count=VALUES(package_count),
            description=VALUES(description), is_fragile=VALUES(is_fragile), declared_value=VALUES(declared_value),
            status=VALUES(status), delivery_stage=VALUES(delivery_stage), proposal_json=VALUES(proposal_json),
            history_json=VALUES(history_json), client_decision_date=VALUES(client_decision_date),
            client_notes=VALUES(client_notes), denial_reason=VALUES(denial_reason),
            reanalysis_notes=VALUES(reanalysis_notes), completed_at=VALUES(completed_at)';

        $stmt = $pdo->prepare($sql);
        $stmt->execute([
            $quoteId,
            $clientId,
            $cleanName ?: 'Cliente',
            $cleanEmail,
            $cleanPhone,
            $input['createdAt'] ?? $now,
            $input['updatedAt'] ?? $now,
            $input['modality'] ?? 'rodoviario',
            json_encode($dims, JSON_UNESCAPED_UNICODE),
            floatval($input['weight'] ?? 0),
            $input['packageImage'] ?? null,
            trim($input['origin'] ?? ''),
            trim($input['destination'] ?? ''),
            intval($input['packageCount'] ?? 1),
            trim($input['description'] ?? 'Sem descrição detalhada'),
            !empty($input['isFragile']) ? 1 : 0,
            floatval($input['declaredValue'] ?? 0),
            $input['status'] ?? 'PENDIENTE_ANALISIS',
            $input['deliveryStage'] ?? 'cotacao',
            !empty($input['proposal']) ? json_encode($input['proposal'], JSON_UNESCAPED_UNICODE) : null,
            json_encode($history, JSON_UNESCAPED_UNICODE),
            $input['clientDecisionDate'] ?? null,
            $input['clientNotes'] ?? null,
            $input['denialReason'] ?? null,
            $input['reanalysisNotes'] ?? null,
            $input['completedAt'] ?? null
        ]);

        $sel = $pdo->prepare('SELECT * FROM quotes WHERE id = ? LIMIT 1');
        $sel->execute([$quoteId]);
        sendResponse(['success' => true, 'quote' => mapQuoteRow($sel->fetch())], 201);
    }

    if ($method === 'PUT') {
        $id = $_GET['id'] ?? $input['id'] ?? '';
        if (empty($id)) sendResponse(['error' => 'ID da cotação não fornecido.'], 400);

        $sel = $pdo->prepare('SELECT * FROM quotes WHERE id = ? LIMIT 1');
        $sel->execute([$id]);
        $row = $sel->fetch();
        if (!$row) sendResponse(['error' => 'Cotação não encontrada.'], 404);
        $existing = mapQuoteRow($row);

        $status = $input['status'] ?? $existing['status'];
        $stage = $input['deliveryStage'] ?? $existing['deliveryStage'];
        $proposal = array_key_exists('proposal', $input) ? $input['proposal'] : $existing['proposal'];
        $history = (isset($input['history']) && is_array($input['history'])) ? $input['history'] : $existing['history'];
        $decisionDate = $input['clientDecisionDate'] ?? $existing['clientDecisionDate'];
        $clientNotes = $input['clientNotes'] ?? $existing['clientNotes'];
        $denialReason = $input['denialReason'] ?? $existing['denialReason'];
        $reanalysisNotes = $input['reanalysisNotes'] ?? $existing['reanalysisNotes'];
        $completedAt = $input['completedAt'] ?? $existing['completedAt'];
        $updatedAt = $input['updatedAt'] ?? date('c');

        $upd = $pdo->prepare('UPDATE quotes SET status=?, delivery_stage=?, proposal_json=?, history_json=?, client_decision_date=?, client_notes=?, denial_reason=?, reanalysis_notes=?, completed_at=?, updated_at=? WHERE id=?');
        $upd->execute([
            $status,
            $stage,
            $proposal ? json_encode($proposal, JSON_UNESCAPED_UNICODE) : null,
            json_encode($history, JSON_UNESCAPED_UNICODE),
            $decisionDate,
            $clientNotes,
            $denialReason,
            $reanalysisNotes,
            $completedAt,
            $updatedAt,
            $id
        ]);

        $sel->execute([$id]);
        sendResponse(['success' => true, 'quote' => mapQuoteRow($sel->fetch())]);
    }

    if ($method === 'DELETE') {
        $id = $_GET['id'] ?? '';
        if (empty($id)) sendResponse(['error' => 'ID da cotação não fornecido.'], 400);
        $del = $pdo->prepare('DELETE FROM quotes WHERE id = ?');
        $del->execute([$id]);
        if ($del->rowCount() === 0) sendResponse(['error' => 'Cotação não encontrada.'], 404);
        sendResponse(['success' => true, 'message' => 'Cotação excluída com sucesso.']);
    }

    sendResponse(['error' => 'Método HTTP não suportado.'], 405);
}

$quotes = readJsonFile(QUOTES_FILE, []);
$users = readJsonFile(USERS_FILE, []);

// ----------------------------------------------------
// GET /api/quotes.php - Lista todas as cotações
// ----------------------------------------------------
if ($method === 'GET') {
    $clientId = $_GET['clientId'] ?? null;
    $status = $_GET['status'] ?? null;
    $id = $_GET['id'] ?? null;

    if ($id) {
        foreach ($quotes as $q) {
            if (($q['id'] ?? '') === $id) {
                sendResponse(['success' => true, 'quote' => $q]);
            }
        }
        sendResponse(['error' => 'Cotação não encontrada.'], 404);
    }

    $filtered = $quotes;
    if ($clientId) {
        $filtered = array_values(array_filter($filtered, function($q) use ($clientId) {
            return ($q['clientId'] ?? '') === $clientId;
        }));
    }
    if ($status && $status !== 'ALL') {
        $filtered = array_values(array_filter($filtered, function($q) use ($status) {
            return ($q['status'] ?? '') === $status;
        }));
    }

    sendResponse([
        'success' => true,
        'total' => count($filtered),
        'quotes' => $filtered
    ]);
}

// ----------------------------------------------------
// POST /api/quotes.php - Cria nova cotação e cadastra usuário se novo
// ----------------------------------------------------
if ($method === 'POST') {
    $quoteId = $input['id'] ?? ('COT-' . rand(1000, 9999));
    $cleanEmail = trim(strtolower($input['clientEmail'] ?? $input['contactEmail'] ?? ''));
    $cleanName = trim($input['clientName'] ?? $input['contactName'] ?? '');
    $cleanPhone = trim($input['clientPhone'] ?? $input['contactPhone'] ?? '');

    // Se o cliente informou email e não existe na base de usuários, registra no servidor
    $clientId = $input['clientId'] ?? null;
    if ($cleanEmail) {
        $foundUser = null;
        foreach ($users as $u) {
            if (isset($u['email']) && strtolower($u['email']) === $cleanEmail) {
                $foundUser = $u;
                break;
            }
        }
        if (!$foundUser) {
            $newUser = [
                'id' => 'user_cli_' . time() . '_' . rand(100, 999),
                'name' => $cleanName ?: $cleanEmail,
                'email' => $cleanEmail,
                'password' => 'cli' . rand(1000, 9999),
                'phone' => $cleanPhone,
                'company' => '',
                'cpfCnpj' => '',
                'role' => 'client',
                'avatar' => 'https://api.dicebear.com/7.x/initials/svg?seed=' . urlencode($cleanName ?: $cleanEmail),
                'createdAt' => date('c')
            ];
            $users[] = $newUser;
            writeJsonFile(USERS_FILE, $users);
            $clientId = $newUser['id'];
        } else {
            $clientId = $foundUser['id'];
            if (empty($foundUser['phone']) && $cleanPhone) {
                foreach ($users as &$uRef) {
                    if ($uRef['id'] === $foundUser['id']) {
                        $uRef['phone'] = $cleanPhone;
                        break;
                    }
                }
                writeJsonFile(USERS_FILE, $users);
            }
        }
    }

    if (!$clientId) {
        $clientId = 'guest_' . time() . '_' . rand(100, 999);
    }

    $length = floatval($input['dimensions']['length'] ?? $input['length'] ?? 0);
    $width = floatval($input['dimensions']['width'] ?? $input['width'] ?? 0);
    $height = floatval($input['dimensions']['height'] ?? $input['height'] ?? 0);
    $volCm3 = $length * $width * $height;

    $newQuote = [
        'id' => $quoteId,
        'clientId' => $clientId,
        'clientName' => $cleanName ?: 'Cliente',
        'clientEmail' => $cleanEmail,
        'clientPhone' => $cleanPhone,
        'createdAt' => $input['createdAt'] ?? date('c'),
        'modality' => $input['modality'] ?? 'rodoviario',
        'dimensions' => [
            'length' => $length,
            'width' => $width,
            'height' => $height,
            'volumeCm3' => $volCm3
        ],
        'weight' => floatval($input['weight'] ?? 0),
        'packageImage' => $input['packageImage'] ?? null,
        'origin' => trim($input['origin'] ?? ''),
        'destination' => trim($input['destination'] ?? ''),
        'packageCount' => intval($input['packageCount'] ?? 1),
        'description' => trim($input['description'] ?? 'Sem descrição detalhada'),
        'isFragile' => !empty($input['isFragile']),
        'declaredValue' => floatval($input['declaredValue'] ?? 0),
        'status' => $input['status'] ?? 'PENDIENTE_ANALISIS',
        'deliveryStage' => $input['deliveryStage'] ?? 'cotacao',
        'proposal' => $input['proposal'] ?? null,
        'history' => $input['history'] ?? [
            [
                'date' => date('c'),
                'action' => 'Solicitação criada no Servidor',
                'user' => $cleanName ?: 'Cliente',
                'note' => 'Cotação de envio sujeita a análise salva no servidor'
            ]
        ]
    ];

    // Evita duplicata se o ID já existe
    $existingIdx = -1;
    foreach ($quotes as $i => $q) {
        if (($q['id'] ?? '') === $quoteId) {
            $existingIdx = $i;
            break;
        }
    }

    if ($existingIdx >= 0) {
        $quotes[$existingIdx] = $newQuote;
    } else {
        array_unshift($quotes, $newQuote);
    }

    writeJsonFile(QUOTES_FILE, $quotes);
    sendResponse(['success' => true, 'quote' => $newQuote], 201);
}

// ----------------------------------------------------
// PUT /api/quotes.php?id=... - Atualiza status, proposta ou etapa
// ----------------------------------------------------
if ($method === 'PUT') {
    $id = $_GET['id'] ?? $input['id'] ?? '';
    if (empty($id)) {
        sendResponse(['error' => 'ID da cotação não fornecido.'], 400);
    }

    $foundIndex = -1;
    foreach ($quotes as $i => $q) {
        if (($q['id'] ?? '') === $id) {
            $foundIndex = $i;
            break;
        }
    }

    if ($foundIndex < 0) {
        sendResponse(['error' => 'Cotação não encontrada.'], 404);
    }

    // Campos atualizáveis
    if (isset($input['status'])) $quotes[$foundIndex]['status'] = $input['status'];
    if (isset($input['deliveryStage'])) $quotes[$foundIndex]['deliveryStage'] = $input['deliveryStage'];
    if (isset($input['proposal'])) $quotes[$foundIndex]['proposal'] = $input['proposal'];
    if (isset($input['reanalysisNotes'])) $quotes[$foundIndex]['reanalysisNotes'] = $input['reanalysisNotes'];
    if (isset($input['denialReason'])) $quotes[$foundIndex]['denialReason'] = $input['denialReason'];
    if (isset($input['clientDecisionDate'])) $quotes[$foundIndex]['clientDecisionDate'] = $input['clientDecisionDate'];
    if (isset($input['history']) && is_array($input['history'])) $quotes[$foundIndex]['history'] = $input['history'];

    writeJsonFile(QUOTES_FILE, $quotes);
    sendResponse(['success' => true, 'quote' => $quotes[$foundIndex]]);
}

// ----------------------------------------------------
// DELETE /api/quotes.php?id=... - Exclui cotação
// ----------------------------------------------------
if ($method === 'DELETE') {
    $id = $_GET['id'] ?? '';
    if (empty($id)) {
        sendResponse(['error' => 'ID da cotação não fornecido.'], 400);
    }

    $initialCount = count($quotes);
    $quotes = array_values(array_filter($quotes, function($q) use ($id) {
        return ($q['id'] ?? '') !== $id;
    }));

    if (count($quotes) === $initialCount) {
        sendResponse(['error' => 'Cotação não encontrada.'], 404);
    }

    writeJsonFile(QUOTES_FILE, $quotes);
    sendResponse(['success' => true, 'message' => 'Cotação excluída com sucesso.']);
}

sendResponse(['error' => 'Método HTTP não suportado.'], 405);
