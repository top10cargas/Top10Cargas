/**
 * TOP10 CARGAS - Cloudflare Worker API + Cloudflare D1 (SQLite)
 * ==============================================================
 * Backend serverless global para sincronização em tempo real entre
 * clientes (celular/PC) e o painel do administrador (top10cargas@hotmail.com).
 *
 * Rotas suportadas (REST e legado .php):
 * - GET    /api/health       (/api/health.php)
 * - GET    /api/sync
 * - POST   /api/auth/login   (/api/auth.php)
 * - POST   /api/auth/register (/api/auth.php?action=register)
 * - GET    /api/users        (/api/users.php)
 * - POST   /api/users        (/api/users.php)
 * - PUT    /api/users/:id    (/api/users.php?id=...)
 * - DELETE /api/users/:id    (/api/users.php?id=...)
 * - GET    /api/quotes       (/api/quotes.php)
 * - POST   /api/quotes       (/api/quotes.php)
 * - PUT    /api/quotes/:id   (/api/quotes.php?id=...)
 * - DELETE /api/quotes/:id   (/api/quotes.php?id=...)
 * - GET    /api/messages     (/api/messages.php)
 * - POST   /api/messages     (/api/messages.php)
 * - PUT    /api/messages/read
 */

const DEFAULT_ADMIN_EMAIL = 'top10cargas@hotmail.com';
const MAX_IMAGE_CHARS = 750000; // ~550KB binário para respeitar limite por linha do D1 (1MB)

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
  'Access-Control-Max-Age': '86400'
};

let schemaInitialized = false;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS
    }
  });
}

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function sanitizeImageForD1(img) {
  if (!img || typeof img !== 'string') return null;
  if (img.length > MAX_IMAGE_CHARS) {
    return null;
  }
  return img;
}

async function readBody(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch {
    return {};
  }
}

async function ensureSchema(db) {
  if (schemaInitialized) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        company TEXT NOT NULL DEFAULT '',
        cpf_cnpj TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'client',
        avatar TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS quotes (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        client_name TEXT NOT NULL,
        client_email TEXT NOT NULL DEFAULT '',
        client_phone TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        modality TEXT NOT NULL DEFAULT 'rodoviario',
        dimensions_json TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 0,
        package_image TEXT,
        origin TEXT NOT NULL,
        destination TEXT NOT NULL,
        package_count INTEGER NOT NULL DEFAULT 1,
        description TEXT NOT NULL DEFAULT '',
        is_fragile INTEGER NOT NULL DEFAULT 0,
        declared_value REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'PENDIENTE_ANALISIS',
        delivery_stage TEXT NOT NULL DEFAULT 'cotacao',
        proposal_json TEXT,
        history_json TEXT NOT NULL,
        client_decision_date TEXT,
        client_notes TEXT,
        denial_reason TEXT,
        reanalysis_notes TEXT,
        completed_at TEXT
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_quotes_client_id ON quotes(client_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_quotes_created_at ON quotes(created_at DESC)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        sender_role TEXT NOT NULL DEFAULT 'client',
        recipient_id TEXT NOT NULL,
        text TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        read INTEGER NOT NULL DEFAULT 0
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON messages(timestamp)`)
  ]);
  schemaInitialized = true;
}

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    email: row.email || '',
    password: row.password || '',
    phone: row.phone || '',
    company: row.company || '',
    cpfCnpj: row.cpf_cnpj || '',
    role: row.role || 'client',
    avatar: row.avatar || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapQuoteRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    clientEmail: row.client_email || '',
    clientPhone: row.client_phone || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    modality: row.modality || 'rodoviario',
    dimensions: safeJsonParse(row.dimensions_json, { length: 0, width: 0, height: 0, volumeCm3: 0 }),
    weight: Number(row.weight) || 0,
    packageImage: row.package_image || null,
    origin: row.origin || '',
    destination: row.destination || '',
    packageCount: Number(row.package_count) || 1,
    description: row.description || '',
    isFragile: Boolean(row.is_fragile),
    declaredValue: Number(row.declared_value) || 0,
    status: row.status || 'PENDIENTE_ANALISIS',
    deliveryStage: row.delivery_stage || 'cotacao',
    proposal: safeJsonParse(row.proposal_json, null),
    history: safeJsonParse(row.history_json, []),
    clientDecisionDate: row.client_decision_date || null,
    clientNotes: row.client_notes || null,
    denialReason: row.denial_reason || null,
    reanalysisNotes: row.reanalysis_notes || null,
    completedAt: row.completed_at || null
  };
}

function mapMessageRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderRole: row.sender_role || 'client',
    recipientId: row.recipient_id,
    text: row.text,
    timestamp: row.timestamp,
    read: Boolean(row.read)
  };
}

async function upsertUserRecord(db, userData, adminEmail) {
  const cleanEmail = String(userData.email || '').trim().toLowerCase();
  if (!cleanEmail || cleanEmail === adminEmail) return null;

  const now = new Date().toISOString();
  const existing = await db
    .prepare('SELECT * FROM users WHERE LOWER(email) = ? OR id = ? LIMIT 1')
    .bind(cleanEmail, userData.id || '')
    .first();

  if (existing) {
    const nextName = (userData.name !== undefined && String(userData.name).trim())
      ? String(userData.name).trim()
      : existing.name;
    const nextPassword = (userData.password !== undefined && String(userData.password).trim())
      ? String(userData.password).trim()
      : existing.password;
    const nextPhone = (userData.phone !== undefined && String(userData.phone).trim())
      ? String(userData.phone).trim()
      : existing.phone;
    const nextCompany = (userData.company !== undefined && String(userData.company).trim())
      ? String(userData.company).trim()
      : existing.company;
    const nextCpf = (userData.cpfCnpj !== undefined && String(userData.cpfCnpj).trim())
      ? String(userData.cpfCnpj).trim()
      : existing.cpf_cnpj;
    const nextRole = userData.role || existing.role || 'client';
    const nextAvatar = sanitizeImageForD1(userData.avatar) || existing.avatar || '';

    await db.prepare(`
      UPDATE users
      SET name = ?, password = ?, phone = ?, company = ?, cpf_cnpj = ?, role = ?, avatar = ?, updated_at = ?
      WHERE id = ?
    `).bind(nextName, nextPassword, nextPhone, nextCompany, nextCpf, nextRole, nextAvatar, now, existing.id).run();

    const updated = await db.prepare('SELECT * FROM users WHERE id = ?').bind(existing.id).first();
    return { user: mapUserRow(updated), updated: true, created: false };
  }

  const newId = userData.id && !String(userData.id).startsWith('guest_')
    ? String(userData.id)
    : `user_cli_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;
  const cleanName = String(userData.name || cleanEmail.split('@')[0]).trim();
  const password = String(userData.password || `cli${Math.floor(1000 + Math.random() * 9000)}`).trim();
  const phone = String(userData.phone || '').trim();
  const company = String(userData.company || '').trim();
  const cpfCnpj = String(userData.cpfCnpj || '').trim();
  const role = userData.role === 'admin' ? 'admin' : 'client';
  const avatar = sanitizeImageForD1(userData.avatar)
    || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(cleanName)}`;
  const createdAt = userData.createdAt || now;

  await db.prepare(`
    INSERT INTO users (id, name, email, password, phone, company, cpf_cnpj, role, avatar, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      name = CASE WHEN excluded.name != '' THEN excluded.name ELSE users.name END,
      phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE users.phone END,
      company = CASE WHEN excluded.company != '' THEN excluded.company ELSE users.company END,
      cpf_cnpj = CASE WHEN excluded.cpf_cnpj != '' THEN excluded.cpf_cnpj ELSE users.cpf_cnpj END,
      avatar = CASE WHEN excluded.avatar != '' THEN excluded.avatar ELSE users.avatar END,
      updated_at = excluded.updated_at
  `).bind(newId, cleanName, cleanEmail, password, phone, company, cpfCnpj, role, avatar, createdAt, now).run();

  const inserted = await db.prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1').bind(cleanEmail).first();
  return { user: mapUserRow(inserted), updated: false, created: true };
}

async function listNonAdminUsers(db, adminEmail, { role = null, search = '' } = {}) {
  const { results } = await db
    .prepare('SELECT * FROM users WHERE LOWER(email) != ? ORDER BY created_at DESC')
    .bind(adminEmail)
    .all();

  let list = (results || []).map(mapUserRow);
  if (role) {
    list = list.filter(u => u.role === role);
  }
  const cleanSearch = String(search || '').trim().toLowerCase();
  if (cleanSearch) {
    list = list.filter(u =>
      u.name.toLowerCase().includes(cleanSearch) ||
      u.email.toLowerCase().includes(cleanSearch) ||
      u.phone.toLowerCase().includes(cleanSearch) ||
      u.company.toLowerCase().includes(cleanSearch)
    );
  }
  return list;
}

function normalizePath(pathname) {
  let p = pathname.replace(/\/+$/, '') || '/';
  if (p.startsWith('/api/')) {
    p = p.slice(4);
  } else if (p === '/api') {
    p = '/';
  }
  return p;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (!env.DB) {
      return jsonResponse({
        error: 'Binding D1 "DB" não configurado no Cloudflare Worker. Configure [[d1_databases]] em wrangler.toml.'
      }, 500);
    }

    try {
      await ensureSchema(env.DB);
    } catch (err) {
      return jsonResponse({ error: `Falha ao inicializar schema D1: ${err.message}` }, 500);
    }

    const adminEmail = String(env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
    const url = new URL(request.url);
    const route = normalizePath(url.pathname);
    const method = (url.searchParams.get('_method') || request.headers.get('X-HTTP-Method-Override') || request.method).toUpperCase();

    try {
      // --------------------------------------------------
      // HEALTH CHECK
      // --------------------------------------------------
      if ((route === '/' || route === '/health' || route === '/health.php') && method === 'GET') {
        const usersCount = await env.DB
          .prepare('SELECT COUNT(*) AS cnt FROM users WHERE LOWER(email) != ?')
          .bind(adminEmail)
          .first();
        const quotesCount = await env.DB
          .prepare('SELECT COUNT(*) AS cnt FROM quotes')
          .first();
        const messagesCount = await env.DB
          .prepare('SELECT COUNT(*) AS cnt FROM messages')
          .first();

        return jsonResponse({
          status: 'online',
          server: 'Top10 Cargas Cloudflare Worker + D1',
          database: 'Cloudflare D1',
          version: '2.0.0',
          timestamp: new Date().toISOString(),
          stats: {
            users_count: Number(usersCount?.cnt || 0),
            quotes_count: Number(quotesCount?.cnt || 0),
            messages_count: Number(messagesCount?.cnt || 0)
          }
        });
      }

      // --------------------------------------------------
      // SYNC COMPLETO (1 chamada para users + quotes + messages)
      // --------------------------------------------------
      if ((route === '/sync' || route === '/sync.php') && method === 'GET') {
        const [users, quotesRes, msgsRes] = await Promise.all([
          listNonAdminUsers(env.DB, adminEmail),
          env.DB.prepare('SELECT * FROM quotes ORDER BY created_at DESC').all(),
          env.DB.prepare('SELECT * FROM messages ORDER BY timestamp ASC').all()
        ]);
        const quotes = (quotesRes.results || []).map(mapQuoteRow);
        const messages = (msgsRes.results || []).map(mapMessageRow);
        return jsonResponse({
          success: true,
          timestamp: new Date().toISOString(),
          users,
          quotes,
          messages
        });
      }

      // --------------------------------------------------
      // AUTH (login & register)
      // --------------------------------------------------
      if ((route === '/auth.php' || route === '/auth/login' || route === '/auth/register') && method === 'POST') {
        const body = await readBody(request);
        const action = route === '/auth/register'
          ? 'register'
          : (url.searchParams.get('action') || 'login');

        if (action === 'register') {
          const cleanEmail = String(body.email || '').trim().toLowerCase();
          const pass = String(body.password || '').trim();
          if (!cleanEmail) return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
          if (!pass || pass.length < 4) return jsonResponse({ error: 'A senha deve ter no mínimo 4 caracteres.' }, 400);

          const existing = await env.DB
            .prepare('SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1')
            .bind(cleanEmail)
            .first();
          if (existing) {
            return jsonResponse({ error: 'Já existe uma conta cadastrada com este e-mail.' }, 409);
          }
          const result = await upsertUserRecord(env.DB, body, adminEmail);
          return jsonResponse({ success: true, user: result.user }, 201);
        }

        const identifier = String(body.identifier || body.email || '').trim().toLowerCase();
        const password = String(body.password || '').trim();
        if (!identifier || !password) {
          return jsonResponse({ error: 'Informe e-mail ou CPF e senha.' }, 400);
        }

        const digitsOnly = identifier.replace(/\D/g, '');
        const { results } = await env.DB.prepare('SELECT * FROM users').all();
        const found = (results || []).find(u => {
          if (u.email && u.email.toLowerCase() === identifier) return true;
          if (digitsOnly.length >= 8) {
            const cpf = String(u.cpf_cnpj || '').replace(/\D/g, '');
            const phone = String(u.phone || '').replace(/\D/g, '');
            if (cpf === digitsOnly || phone === digitsOnly) return true;
          }
          return false;
        });

        if (!found) {
          return jsonResponse({ error: 'Conta não encontrada.' }, 404);
        }
        if (found.password !== password) {
          return jsonResponse({ error: 'Senha incorreta.' }, 401);
        }
        return jsonResponse({ success: true, user: mapUserRow(found) });
      }

      // --------------------------------------------------
      // USERS
      // --------------------------------------------------
      if (route === '/users' || route === '/users.php' || route.startsWith('/users/')) {
        const pathId = route.startsWith('/users/') ? decodeURIComponent(route.slice('/users/'.length)) : null;

        if (method === 'GET') {
          if (pathId) {
            const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(pathId).first();
            if (!row) return jsonResponse({ error: 'Usuário não encontrado.' }, 404);
            return jsonResponse({ success: true, user: mapUserRow(row) });
          }
          const users = await listNonAdminUsers(env.DB, adminEmail, {
            role: url.searchParams.get('role'),
            search: url.searchParams.get('search') || ''
          });
          return jsonResponse({ success: true, total: users.length, users });
        }

        if (method === 'POST') {
          const body = await readBody(request);
          const cleanEmail = String(body.email || '').trim().toLowerCase();
          if (!cleanEmail) return jsonResponse({ error: 'Informe o e-mail do usuário.' }, 400);
          if (cleanEmail === adminEmail) {
            return jsonResponse({ success: true, ignoredAdmin: true });
          }
          const result = await upsertUserRecord(env.DB, body, adminEmail);
          return jsonResponse(
            { success: true, user: result.user, created: result.created, updated: result.updated },
            result.created ? 201 : 200
          );
        }

        if (method === 'PUT' || method === 'PATCH') {
          const body = await readBody(request);
          const id = pathId || url.searchParams.get('id') || body.id;
          if (!id) return jsonResponse({ error: 'ID do usuário não fornecido.' }, 400);

          const existing = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
          if (!existing) return jsonResponse({ error: 'Usuário não encontrado.' }, 404);

          const now = new Date().toISOString();
          const nextName = body.name !== undefined ? String(body.name).trim() : existing.name;
          const nextPassword = body.password !== undefined ? String(body.password).trim() : existing.password;
          const nextPhone = body.phone !== undefined ? String(body.phone).trim() : existing.phone;
          const nextCompany = body.company !== undefined ? String(body.company).trim() : existing.company;
          const nextCpf = body.cpfCnpj !== undefined ? String(body.cpfCnpj).trim() : existing.cpf_cnpj;
          const nextRole = body.role !== undefined ? body.role : existing.role;
          const nextAvatar = body.avatar !== undefined
            ? (sanitizeImageForD1(body.avatar) || existing.avatar)
            : existing.avatar;

          await env.DB.prepare(`
            UPDATE users
            SET name = ?, password = ?, phone = ?, company = ?, cpf_cnpj = ?, role = ?, avatar = ?, updated_at = ?
            WHERE id = ?
          `).bind(nextName, nextPassword, nextPhone, nextCompany, nextCpf, nextRole, nextAvatar, now, id).run();

          const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
          return jsonResponse({ success: true, user: mapUserRow(updated) });
        }

        if (method === 'DELETE') {
          const id = pathId || url.searchParams.get('id');
          if (!id) return jsonResponse({ error: 'ID do usuário não fornecido.' }, 400);
          const res = await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
          if (!res.meta || res.meta.changes === 0) {
            return jsonResponse({ error: 'Usuário não encontrado.' }, 404);
          }
          return jsonResponse({ success: true, message: 'Usuário excluído.' });
        }
      }

      // --------------------------------------------------
      // QUOTES
      // --------------------------------------------------
      if (route === '/quotes' || route === '/quotes.php' || route.startsWith('/quotes/')) {
        const pathId = route.startsWith('/quotes/') ? decodeURIComponent(route.slice('/quotes/'.length)) : null;

        if (method === 'GET') {
          const singleId = pathId || url.searchParams.get('id');
          if (singleId) {
            const row = await env.DB.prepare('SELECT * FROM quotes WHERE id = ?').bind(singleId).first();
            if (!row) return jsonResponse({ error: 'Cotação não encontrada.' }, 404);
            return jsonResponse({ success: true, quote: mapQuoteRow(row) });
          }

          const clientId = url.searchParams.get('clientId');
          const status = url.searchParams.get('status');
          const { results } = await env.DB.prepare('SELECT * FROM quotes ORDER BY created_at DESC').all();
          let quotes = (results || []).map(mapQuoteRow);

          if (clientId) quotes = quotes.filter(q => q.clientId === clientId);
          if (status && status !== 'ALL') quotes = quotes.filter(q => q.status === status);

          return jsonResponse({ success: true, total: quotes.length, quotes });
        }

        if (method === 'POST') {
          const data = await readBody(request);
          const now = new Date().toISOString();
          const cleanEmail = String(data.clientEmail || data.contactEmail || '').trim().toLowerCase();
          const cleanName = String(data.clientName || data.contactName || (cleanEmail ? cleanEmail.split('@')[0] : 'Cliente')).trim();
          const cleanPhone = String(data.clientPhone || data.contactPhone || '').trim();

          let resolvedClientId = data.clientId || null;
          if (cleanEmail && cleanEmail !== adminEmail) {
            const userRes = await upsertUserRecord(env.DB, {
              id: (resolvedClientId && !String(resolvedClientId).startsWith('guest_')) ? resolvedClientId : undefined,
              name: cleanName,
              email: cleanEmail,
              phone: cleanPhone,
              role: 'client'
            }, adminEmail);
            if (userRes && userRes.user) {
              resolvedClientId = userRes.user.id;
            }
          }
          if (!resolvedClientId) {
            resolvedClientId = `guest_${Date.now()}`;
          }

          const quoteId = String(data.id || `COT-${Math.floor(1000 + Math.random() * 9000)}`);
          const dims = data.dimensions || {
            length: parseFloat(data.length) || 0,
            width: parseFloat(data.width) || 0,
            height: parseFloat(data.height) || 0,
            volumeCm3: (parseFloat(data.length) || 0) * (parseFloat(data.width) || 0) * (parseFloat(data.height) || 0)
          };
          const history = Array.isArray(data.history) && data.history.length > 0
            ? data.history
            : [{
                date: now,
                action: 'Solicitação criada',
                user: cleanName,
                note: 'Cotação de envio sujeita a análise'
              }];

          const safeImg = sanitizeImageForD1(data.packageImage);

          await env.DB.prepare(`
            INSERT INTO quotes (
              id, client_id, client_name, client_email, client_phone,
              created_at, updated_at, modality, dimensions_json, weight,
              package_image, origin, destination, package_count, description,
              is_fragile, declared_value, status, delivery_stage, proposal_json,
              history_json, client_decision_date, client_notes, denial_reason,
              reanalysis_notes, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              client_id = excluded.client_id,
              client_name = excluded.client_name,
              client_email = excluded.client_email,
              client_phone = excluded.client_phone,
              updated_at = excluded.updated_at,
              modality = excluded.modality,
              dimensions_json = excluded.dimensions_json,
              weight = excluded.weight,
              package_image = COALESCE(excluded.package_image, quotes.package_image),
              origin = excluded.origin,
              destination = excluded.destination,
              package_count = excluded.package_count,
              description = excluded.description,
              is_fragile = excluded.is_fragile,
              declared_value = excluded.declared_value,
              status = excluded.status,
              delivery_stage = excluded.delivery_stage,
              proposal_json = excluded.proposal_json,
              history_json = excluded.history_json,
              client_decision_date = excluded.client_decision_date,
              client_notes = excluded.client_notes,
              denial_reason = excluded.denial_reason,
              reanalysis_notes = excluded.reanalysis_notes,
              completed_at = excluded.completed_at
          `).bind(
            quoteId,
            resolvedClientId,
            cleanName,
            cleanEmail,
            cleanPhone,
            data.createdAt || now,
            data.updatedAt || now,
            data.modality || 'rodoviario',
            JSON.stringify(dims),
            parseFloat(data.weight) || 0,
            safeImg,
            String(data.origin || ''),
            String(data.destination || ''),
            parseInt(data.packageCount, 10) || 1,
            String(data.description || 'Sem descrição detalhada'),
            data.isFragile ? 1 : 0,
            parseFloat(data.declaredValue) || 0,
            data.status || 'PENDIENTE_ANALISIS',
            data.deliveryStage || 'cotacao',
            data.proposal ? JSON.stringify(data.proposal) : null,
            JSON.stringify(history),
            data.clientDecisionDate || null,
            data.clientNotes || null,
            data.denialReason || null,
            data.reanalysisNotes || null,
            data.completedAt || null
          ).run();

          const saved = await env.DB.prepare('SELECT * FROM quotes WHERE id = ?').bind(quoteId).first();
          return jsonResponse({ success: true, quote: mapQuoteRow(saved) }, 201);
        }

        if (method === 'PUT' || method === 'PATCH') {
          const updates = await readBody(request);
          const id = pathId || url.searchParams.get('id') || updates.id;
          if (!id) return jsonResponse({ error: 'ID da cotação não fornecido.' }, 400);

          const existingRow = await env.DB.prepare('SELECT * FROM quotes WHERE id = ?').bind(id).first();
          if (!existingRow) return jsonResponse({ error: 'Cotação não encontrada.' }, 404);

          const existing = mapQuoteRow(existingRow);
          const merged = { ...existing, ...updates, updatedAt: updates.updatedAt || new Date().toISOString() };

          await env.DB.prepare(`
            UPDATE quotes SET
              status = ?,
              delivery_stage = ?,
              proposal_json = ?,
              history_json = ?,
              client_decision_date = ?,
              client_notes = ?,
              denial_reason = ?,
              reanalysis_notes = ?,
              completed_at = ?,
              updated_at = ?
            WHERE id = ?
          `).bind(
            merged.status,
            merged.deliveryStage || 'cotacao',
            merged.proposal ? JSON.stringify(merged.proposal) : null,
            JSON.stringify(merged.history || []),
            merged.clientDecisionDate || null,
            merged.clientNotes || null,
            merged.denialReason || null,
            merged.reanalysisNotes || null,
            merged.completedAt || null,
            merged.updatedAt,
            id
          ).run();

          const updatedRow = await env.DB.prepare('SELECT * FROM quotes WHERE id = ?').bind(id).first();
          return jsonResponse({ success: true, quote: mapQuoteRow(updatedRow) });
        }

        if (method === 'DELETE') {
          const id = pathId || url.searchParams.get('id');
          if (!id) return jsonResponse({ error: 'ID da cotação não fornecido.' }, 400);
          const res = await env.DB.prepare('DELETE FROM quotes WHERE id = ?').bind(id).run();
          if (!res.meta || res.meta.changes === 0) {
            return jsonResponse({ error: 'Cotação não encontrada.' }, 404);
          }
          return jsonResponse({ success: true, message: 'Cotação excluída.' });
        }
      }

      // --------------------------------------------------
      // MESSAGES (Chat)
      // --------------------------------------------------
      if (route === '/messages' || route === '/messages.php' || route === '/messages/read') {
        if ((route === '/messages/read' || url.searchParams.get('action') === 'read') && (method === 'PUT' || method === 'POST')) {
          const body = await readBody(request);
          const { recipientId, senderId } = body;
          if (!recipientId || !senderId) {
            return jsonResponse({ error: 'recipientId e senderId são obrigatórios.' }, 400);
          }
          await env.DB.prepare('UPDATE messages SET read = 1 WHERE recipient_id = ? AND sender_id = ?')
            .bind(recipientId, senderId)
            .run();
          return jsonResponse({ success: true });
        }

        if (method === 'GET') {
          const user1 = url.searchParams.get('user1');
          const user2 = url.searchParams.get('user2');
          const { results } = await env.DB.prepare('SELECT * FROM messages ORDER BY timestamp ASC').all();
          let messages = (results || []).map(mapMessageRow);
          if (user1 && user2) {
            messages = messages.filter(m =>
              (m.senderId === user1 && m.recipientId === user2) ||
              (m.senderId === user2 && m.recipientId === user1)
            );
          }
          return jsonResponse({ success: true, messages });
        }

        if (method === 'POST') {
          const body = await readBody(request);
          const text = String(body.text || '').trim();
          if (!text) return jsonResponse({ error: 'Texto da mensagem obrigatório.' }, 400);

          const newMsg = {
            id: body.id || `msg_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            senderId: body.senderId || 'user_admin_top10',
            senderName: body.senderName || 'Top 10 Cargas',
            senderRole: body.senderRole || 'client',
            recipientId: body.recipientId || 'user_admin_top10',
            text,
            timestamp: body.timestamp || new Date().toISOString(),
            read: body.read ? 1 : 0
          };

          await env.DB.prepare(`
            INSERT OR IGNORE INTO messages (id, sender_id, sender_name, sender_role, recipient_id, text, timestamp, read)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            newMsg.id,
            newMsg.senderId,
            newMsg.senderName,
            newMsg.senderRole,
            newMsg.recipientId,
            newMsg.text,
            newMsg.timestamp,
            newMsg.read
          ).run();

          return jsonResponse({ success: true, message: { ...newMsg, read: Boolean(newMsg.read) } }, 201);
        }
      }

      return jsonResponse({ error: 'Rota não encontrada.', path: route }, 404);
    } catch (err) {
      return jsonResponse({ error: err.message || 'Erro interno no Worker.' }, 500);
    }
  }
};
