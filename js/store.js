/**
 * LOGIX BRASIL - Gerenciamento de Estado Dinâmico & Persistência Local
 * Suporte a envios em todo o território brasileiro (Rodoviário e Aéreo) em BRL (R$)
 * Autenticação restrita de Administrador: top10cargas@hotmail.com / Caxias844$
 * Upload de imagem da caixa e rastreamento contínuo de entregas
 * 
 * ARQUITETURA REFATORADA:
 * 1. Dados estáticos (mensagens, usuários e cotações predeterminadas) separados em staticData.js
 * 2. Suporte a paginação e carga diferida (lazy loading) para grandes volumes de dados
 * 3. Rotina programada de eliminação de dados temporários e controle de retenção com TTL
 */

const STORAGE_KEYS = {
  QUOTES: 'logixbrasil_quotes',
  USERS: 'logixbrasil_users',
  CURRENT_USER: 'logixbrasil_current_user',
  NOTIFICATIONS: 'logixbrasil_notifications',
  MESSAGES: 'top10cargas_messages',
  ADMIN_PHONES: 'top10cargas_admin_phones',
  PHONE_ALERTS: 'top10cargas_phone_alerts',
  TEMP_CACHE: 'top10cargas_temp_cache',
  LAST_CLEANUP: 'top10cargas_last_cleanup',
  RETENTION_CONFIG: 'top10cargas_retention_config',
  ADMIN_WEBHOOK: 'top10cargas_admin_webhook',
  SERVER_URL: 'top10cargas_server_url',
  SERVER_ENABLED: 'top10cargas_server_enabled'
};

const SERVER_CONFIG = {
  normalizeUrl(rawUrl) {
    if (!rawUrl || !String(rawUrl).trim()) return '';
    let clean = String(rawUrl).trim().replace(/\/+$/, '');
    // Evita duplicar /api e garante que URLs de Cloudflare Worker (*.workers.dev) apontem para /api
    if (!clean.endsWith('/api')) {
      clean += '/api';
    }
    return clean;
  },
  getUrl() {
    if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
      const host = (window.location.hostname || '').toLowerCase();
      // Se estiver rodando direto no InfinityFree (mesma origem evita bloqueio anti-bot e mistura HTTP/HTTPS)
      if (host.endsWith('.rf.gd') || host.endsWith('.infinityfreeapp.com') || host.endsWith('.epizy.com') || host.endsWith('.42web.io')) {
        return window.location.origin + '/api';
      }
    }
    if (typeof window !== 'undefined' && window.TOP10_SERVER_CONFIG && window.TOP10_SERVER_CONFIG.serverUrl && window.TOP10_SERVER_CONFIG.serverUrl.trim()) {
      const configUrl = this.normalizeUrl(window.TOP10_SERVER_CONFIG.serverUrl);
      const custom = localStorage.getItem(STORAGE_KEYS.SERVER_URL);
      // Se o admin salvou uma URL customizada diferente da padrão quebrada, respeita; caso contrário usa config.js
      if (custom && custom.trim() && !custom.includes('top10cargas.com/api')) {
        return this.normalizeUrl(custom);
      }
      return configUrl;
    }
    const custom = localStorage.getItem(STORAGE_KEYS.SERVER_URL);
    if (custom && custom.trim()) {
      return this.normalizeUrl(custom);
    }
    if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
      const host = window.location.hostname || '';
      if (!host.endsWith('github.io')) {
        return window.location.origin + '/api';
      }
    }
    return 'https://top10cargas.rf.gd/api';
  },
  setUrl(url) {
    if (url && url.trim()) {
      localStorage.setItem(STORAGE_KEYS.SERVER_URL, this.normalizeUrl(url));
    } else {
      localStorage.removeItem(STORAGE_KEYS.SERVER_URL);
    }
  },
  isEnabled() {
    return localStorage.getItem(STORAGE_KEYS.SERVER_ENABLED) !== 'false';
  },
  setEnabled(enabled) {
    localStorage.setItem(STORAGE_KEYS.SERVER_ENABLED, enabled ? 'true' : 'false');
  }
};

// Fallback de segurança caso staticData.js não seja carregado antes
const getStaticSource = () => {
  if (typeof window !== 'undefined' && window.LOGIX_STATIC) {
    return window.LOGIX_STATIC;
  }
  return {
    ADMIN_CREDENTIALS: window.ADMIN_CREDENTIALS || {
      email: 'top10cargas@hotmail.com',
      password: 'Caxias844$',
      name: 'Top 10 Cargas Brasil',
      company: 'Top 10 Cargas & Logística Nacional'
    },
    DEFAULT_USERS: window.DEFAULT_USERS || [],
    DEFAULT_MESSAGES: window.DEFAULT_MESSAGES || [],
    DEFAULT_ADMIN_PHONES: window.DEFAULT_ADMIN_PHONES || [],
    DEFAULT_QUOTES: window.DEFAULT_QUOTES || [],
    SAMPLE_PACKAGE_IMAGE: window.SAMPLE_PACKAGE_IMAGE || '',
    clone: (data) => JSON.parse(JSON.stringify(data)),
    getInitialUsers: () => JSON.parse(JSON.stringify(window.DEFAULT_USERS || [])),
    getInitialMessages: () => JSON.parse(JSON.stringify(window.DEFAULT_MESSAGES || [])),
    getInitialQuotes: () => JSON.parse(JSON.stringify(window.DEFAULT_QUOTES || [])),
    getInitialAdminPhones: () => JSON.parse(JSON.stringify(window.DEFAULT_ADMIN_PHONES || []))
  };
};

class Store {
  constructor() {
    this.users = [];
    this.quotes = [];
    this.currentUser = null;
    this.notifications = [];
    this.messages = [];
    this.adminPhones = [];
    this.phoneAlerts = [];
    this.resetCodes = {};
    this.tempCache = {};
    this.listeners = [];
    this.cleanupIntervalId = null;

    // Configuração de retenção de dados temporários
    this.retentionConfig = {
      resetCodeTtlMinutes: 10,       // Códigos de redefinição de senha duram 10 minutos
      guestQuoteTtlDays: 7,          // Cotações temporárias de visitante sem cadastro expiram em 7 dias
      readNotificationsTtlDays: 30,  // Notificações lidas expiram após 30 dias
      testAlertsTtlHours: 24,        // Alertas de teste expiram em 24h
      maxAlertsHistory: 100,         // Limite máximo de alertas armazenados no log
      defaultTempTtlMinutes: 60      // TTL padrão para entradas de cache temporário (1h)
    };

    this.lastCleanup = null;
    this.serverConfig = SERVER_CONFIG;
    this.serverOnline = false;
    this.serverLastSync = null;
    this.serverError = null;
    this.serverDatabaseName = null;
    this._syncPromise = null;
    this.init();
  }

  init() {
    const staticData = getStaticSource();

    // 1. Carregar usuários e assegurar integridade do administrador
    const savedUsers = localStorage.getItem(STORAGE_KEYS.USERS);
    if (savedUsers) {
      try {
        this.users = JSON.parse(savedUsers);
      } catch (e) {
        this.users = staticData.getInitialUsers();
      }
    } else {
      this.users = staticData.getInitialUsers();
    }
    this.ensureAdminUser();
    this.saveUsers();

    // 2. Carregar cotações
    const savedQuotes = localStorage.getItem(STORAGE_KEYS.QUOTES);
    if (savedQuotes) {
      try {
        this.quotes = JSON.parse(savedQuotes);
        this.quotes.forEach(q => {
          if (!q.deliveryStage) {
            if (q.status === 'COMPLETADO') q.deliveryStage = 'entregue';
            else if (q.status === 'ACEPTADA') q.deliveryStage = 'em_transito';
            else q.deliveryStage = 'cotacao';
          }
        });
        localStorage.setItem(STORAGE_KEYS.QUOTES, JSON.stringify(this.quotes));
      } catch (e) {
        this.quotes = staticData.getInitialQuotes();
      }
    } else {
      this.quotes = staticData.getInitialQuotes();
      this.saveQuotes();
    }
    this.syncUsersFromQuotes();

    // 2.1 Sincronização em background com o Servidor Próprio
    this.syncWithServer().catch(() => {});

    // 3. Carregar usuário logado
    const savedUser = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
    if (savedUser) {
      try {
        this.currentUser = JSON.parse(savedUser);
        const adminCreds = staticData.ADMIN_CREDENTIALS;
        if (this.currentUser && this.currentUser.role === 'admin') {
          if (this.currentUser.email !== adminCreds.email || this.currentUser.password !== adminCreds.password) {
            this.currentUser = null;
            this.saveCurrentUser();
          }
        }
      } catch (e) {
        this.currentUser = null;
      }
    }

    // 4. Carregar notificações
    const savedNotifs = localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS);
    if (savedNotifs) {
      try {
        this.notifications = JSON.parse(savedNotifs);
      } catch (e) {
        this.notifications = [];
      }
    } else {
      this.notifications = [];
    }

    // 5. Carregar mensagens do chat (LAN Messenger)
    const savedMsgs = localStorage.getItem(STORAGE_KEYS.MESSAGES);
    if (savedMsgs) {
      try {
        this.messages = JSON.parse(savedMsgs);
      } catch (e) {
        this.messages = staticData.getInitialMessages();
      }
    } else {
      this.messages = staticData.getInitialMessages();
      this.saveMessages();
    }

    // 6. Carregar telefones de administradores
    const savedAdminPhones = localStorage.getItem(STORAGE_KEYS.ADMIN_PHONES);
    if (savedAdminPhones) {
      try {
        this.adminPhones = JSON.parse(savedAdminPhones);
      } catch (e) {
        this.adminPhones = staticData.getInitialAdminPhones();
      }
    } else {
      this.adminPhones = staticData.getInitialAdminPhones();
      this.saveAdminPhones();
    }

    // 7. Carregar histórico de alertas telefônicos
    const savedPhoneAlerts = localStorage.getItem(STORAGE_KEYS.PHONE_ALERTS);
    if (savedPhoneAlerts) {
      try {
        this.phoneAlerts = JSON.parse(savedPhoneAlerts);
      } catch (e) {
        this.phoneAlerts = [];
      }
    } else {
      this.phoneAlerts = [];
    }

    // 8. Carregar cache temporário com TTL
    const savedTempCache = localStorage.getItem(STORAGE_KEYS.TEMP_CACHE);
    if (savedTempCache) {
      try {
        this.tempCache = JSON.parse(savedTempCache);
      } catch (e) {
        this.tempCache = {};
      }
    }

    // 9. Carregar dados da última limpeza realizada
    const savedLastCleanup = localStorage.getItem(STORAGE_KEYS.LAST_CLEANUP);
    if (savedLastCleanup) {
      try {
        this.lastCleanup = JSON.parse(savedLastCleanup);
      } catch (e) {
        this.lastCleanup = null;
      }
    }

    // 10. Iniciar rotina agendada de eliminação de dados temporários (a cada 5 minutos)
    this.startTemporaryDataCleanupSchedule(5);

    // 11. Sincronização entre abas do navegador
    window.addEventListener('storage', (event) => {
      if (event.key === STORAGE_KEYS.QUOTES && event.newValue) {
        try { this.quotes = JSON.parse(event.newValue); } catch (e) { /* ignorar */ }
        this.notifyListeners();
      } else if (event.key === STORAGE_KEYS.USERS && event.newValue) {
        try { this.users = JSON.parse(event.newValue); } catch (e) { /* ignorar */ }
        this.notifyListeners();
      } else if (event.key === STORAGE_KEYS.NOTIFICATIONS && event.newValue) {
        try { this.notifications = JSON.parse(event.newValue); } catch (e) { /* ignorar */ }
        this.notifyListeners();
      } else if (event.key === STORAGE_KEYS.MESSAGES && event.newValue) {
        try { this.messages = JSON.parse(event.newValue); } catch (e) { /* ignorar */ }
        this.notifyListeners();
      } else if (event.key === STORAGE_KEYS.ADMIN_PHONES && event.newValue) {
        try { this.adminPhones = JSON.parse(event.newValue); } catch (e) { /* ignorar */ }
        this.notifyListeners();
      } else if (event.key === STORAGE_KEYS.PHONE_ALERTS && event.newValue) {
        try { this.phoneAlerts = JSON.parse(event.newValue); } catch (e) { /* ignorar */ }
        this.notifyListeners();
      } else if (event.key === STORAGE_KEYS.TEMP_CACHE && event.newValue) {
        try { this.tempCache = JSON.parse(event.newValue); } catch (e) { /* ignorar */ }
      }
    });
  }

  // ========================================================
  // SINCRONIZAÇÃO COM CLOUDFLARE D1 / SERVIDOR CENTRAL
  // ========================================================

  async _fetchJson(url, options = {}, timeoutMs = 5000) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, Object.assign({}, options, {
        signal: controller.signal,
        cache: options.cache || 'no-store'
      }));
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text();
      if (!contentType.includes('application/json')) {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} (o servidor retornou página HTML/404 em vez de API JSON — configure a URL do Cloudflare Worker em js/config.js)`);
        }
        throw new Error('Resposta inválida da API (esperado JSON).');
      }
      const data = rawText ? JSON.parse(rawText) : {};
      if (!res.ok) {
        throw new Error(data.error || `Servidor retornou status HTTP ${res.status}`);
      }
      return data;
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error(`Tempo de resposta excedido (${Math.round(timeoutMs / 1000)}s)`);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  _mergeUsersFromServer(serverUsers, keepIds = new Set()) {
    const staticData = getStaticSource();
    const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();
    const demoUserIds = new Set((staticData.DEFAULT_USERS || []).map(u => u.id));
    const validServerUsers = (serverUsers || []).filter(u => u && u.email && u.email.toLowerCase() !== adminEmail);
    const serverIds = new Set(validServerUsers.map(u => u.id));
    const serverEmails = new Set(validServerUsers.map(u => u.email.toLowerCase()));

    // Remove usuários que foram excluídos no servidor (mantém admin, pendentes, recém-enviados e demo se servidor vazio)
    this.users = this.users.filter(lu => {
      if (!lu) return false;
      const luEmail = (lu.email || '').toLowerCase();
      if (luEmail === adminEmail || lu.role === 'admin') return true;
      if (lu._pendingSync || keepIds.has(lu.id)) return true;
      if (serverIds.has(lu.id) || (luEmail && serverEmails.has(luEmail))) return true;
      if (validServerUsers.length === 0 && demoUserIds.has(lu.id)) return true;
      return false;
    });

    validServerUsers.forEach(su => {
      const suEmail = su.email.toLowerCase();
      const localIdx = this.users.findIndex(lu =>
        lu && (lu.id === su.id || (lu.email && lu.email.toLowerCase() === suEmail))
      );
      if (localIdx >= 0) {
        const localUser = this.users[localIdx];
        if (localUser._pendingSync) return;
        const localPwd = localUser.password;
        this.users[localIdx] = Object.assign({}, localUser, su, { _pendingSync: false });
        if (!this.users[localIdx].password && localPwd) {
          this.users[localIdx].password = localPwd;
        }
      } else {
        this.users.push(Object.assign({}, su, { _pendingSync: false }));
      }
    });

    this.ensureAdminUser();
    this.saveUsers();
  }

  _mergeQuotesFromServer(serverQuotes, keepIds = new Set()) {
    const staticData = getStaticSource();
    const demoQuoteIds = new Set((staticData.DEFAULT_QUOTES || []).map(q => q.id));
    const validServerQuotes = (serverQuotes || []).filter(q => q && q.id);
    const serverIds = new Set(validServerQuotes.map(q => q.id));

    // Remove cotações excluídas no servidor (mantém pendentes, recém-enviadas e demo se servidor vazio)
    this.quotes = this.quotes.filter(lq => {
      if (!lq || !lq.id) return false;
      if (lq._pendingSync || keepIds.has(lq.id)) return true;
      if (serverIds.has(lq.id)) return true;
      if (validServerQuotes.length === 0 && demoQuoteIds.has(lq.id)) return true;
      return false;
    });

    validServerQuotes.forEach(sq => {
      const localIdx = this.quotes.findIndex(lq => lq && lq.id === sq.id);
      if (localIdx >= 0) {
        const localQuote = this.quotes[localIdx];
        if (localQuote._pendingSync) return;
        const localImg = localQuote.packageImage;
        this.quotes[localIdx] = Object.assign({}, localQuote, sq, { _pendingSync: false });
        if (!this.quotes[localIdx].packageImage && localImg) {
          this.quotes[localIdx].packageImage = localImg;
        }
      } else {
        this.quotes.unshift(Object.assign({}, sq, { _pendingSync: false }));
      }
    });

    // Ordena mais recentes primeiro
    this.quotes.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    this.saveQuotes();
  }

  _mergeMessagesFromServer(serverMessages) {
    (serverMessages || []).forEach(sm => {
      if (!sm || !sm.id) return;
      const localIdx = this.messages.findIndex(lm => lm && lm.id === sm.id);
      if (localIdx >= 0) {
        if (!this.messages[localIdx]._pendingSync) {
          this.messages[localIdx] = Object.assign({}, this.messages[localIdx], sm, { _pendingSync: false });
        }
      } else {
        this.messages.push(Object.assign({}, sm, { _pendingSync: false }));
      }
    });
    this.messages.sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
    this.saveMessages();
  }

  async _flushPendingToServer(baseUrl, serverUsersCount = 0, serverQuotesCount = 0) {
    const staticData = getStaticSource();
    const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();
    const isFreshServer = serverUsersCount === 0 && serverQuotesCount === 0;
    const demoUserIds = new Set((staticData.DEFAULT_USERS || []).map(u => u.id));
    const demoQuoteIds = new Set((staticData.DEFAULT_QUOTES || []).map(q => q.id));

    const uploadedUserIds = new Set();
    const uploadedQuoteIds = new Set();

    const pendingUsers = this.users.filter(u =>
      u && u.email && u.email.toLowerCase() !== adminEmail &&
      (u._pendingSync || (isFreshServer && !demoUserIds.has(u.id)))
    );

    for (const u of pendingUsers) {
      try {
        const cleanUser = Object.assign({}, u);
        delete cleanUser._pendingSync;
        await this._fetchJson(`${baseUrl}/users.php`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cleanUser)
        }, 5000);
        u._pendingSync = false;
        uploadedUserIds.add(u.id);
      } catch (e) {
        console.warn('Falha ao reenviar usuário pendente:', e.message);
      }
    }

    const pendingQuotes = this.quotes.filter(q =>
      q && q.id && (q._pendingSync || (isFreshServer && !demoQuoteIds.has(q.id)))
    );

    for (const q of pendingQuotes) {
      try {
        const cleanQuote = Object.assign({}, q);
        delete cleanQuote._pendingSync;
        await this._fetchJson(`${baseUrl}/quotes.php`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cleanQuote)
        }, 6000);
        q._pendingSync = false;
        uploadedQuoteIds.add(q.id);
      } catch (e) {
        console.warn('Falha ao reenviar cotação pendente:', e.message);
      }
    }

    const pendingMsgs = this.messages.filter(m => m && m._pendingSync);
    for (const m of pendingMsgs) {
      try {
        const cleanMsg = Object.assign({}, m);
        delete cleanMsg._pendingSync;
        await this._fetchJson(`${baseUrl}/messages.php`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cleanMsg)
        }, 5000);
        m._pendingSync = false;
      } catch (e) {
        console.warn('Falha ao reenviar mensagem pendente:', e.message);
      }
    }

    return { uploadedUserIds, uploadedQuoteIds };
  }

  async syncWithServer() {
    if (!this.serverConfig.isEnabled()) {
      this.serverOnline = false;
      this.serverError = 'Sincronização desativada nas configurações.';
      return false;
    }
    if (this._syncPromise) return this._syncPromise;

    this._syncPromise = (async () => {
      const baseUrl = this.serverConfig.getUrl();
      try {
        // Tenta /sync.php (InfinityFree PHP + MySQL e Worker), depois fallback para /health.php + endpoints individuais
        let syncData = null;
        try {
          syncData = await this._fetchJson(`${baseUrl}/sync.php`, {}, 6000);
        } catch (syncErr) {
          const healthData = await this._fetchJson(`${baseUrl}/health.php`, {}, 5000);
          this.serverDatabaseName = healthData.database || healthData.server || 'API Central';
          const [uData, qData, mData] = await Promise.all([
            this._fetchJson(`${baseUrl}/users.php`, {}, 5000).catch(() => ({ users: [] })),
            this._fetchJson(`${baseUrl}/quotes.php`, {}, 5000).catch(() => ({ quotes: [] })),
            this._fetchJson(`${baseUrl}/messages.php`, {}, 5000).catch(() => ({ messages: [] }))
          ]);
          syncData = {
            database: healthData.database || healthData.server,
            users: uData.users || [],
            quotes: qData.quotes || [],
            messages: mData.messages || []
          };
        }

        this.serverOnline = true;
        this.serverError = null;
        this.serverLastSync = new Date().toISOString();
        this.serverDatabaseName = syncData.database || this.serverDatabaseName || 'MySQL (InfinityFree)';

        const serverUsers = Array.isArray(syncData.users) ? syncData.users : [];
        const serverQuotes = Array.isArray(syncData.quotes) ? syncData.quotes : [];
        const serverMessages = Array.isArray(syncData.messages) ? syncData.messages : [];

        // Sobe eventuais registros criados offline antes de mesclar
        const { uploadedUserIds, uploadedQuoteIds } = await this._flushPendingToServer(baseUrl, serverUsers.length, serverQuotes.length);

        this._mergeUsersFromServer(serverUsers, uploadedUserIds);
        this._mergeQuotesFromServer(serverQuotes, uploadedQuoteIds);
        this._mergeMessagesFromServer(serverMessages);

        this.syncUsersFromQuotes();
        this.notifyListeners();
        return true;
      } catch (e) {
        this.serverOnline = false;
        this.serverError = e.message || 'Não foi possível conectar ao servidor.';
        return false;
      } finally {
        this._syncPromise = null;
      }
    })();

    return this._syncPromise;
  }

  async checkServerHealth(targetUrl = null) {
    const rawUrl = (targetUrl && targetUrl.trim())
      ? targetUrl.trim()
      : this.serverConfig.getUrl();
    const baseUrl = this.serverConfig.normalizeUrl(rawUrl);

    if (!baseUrl) {
      this.serverOnline = false;
      this.serverError = 'URL da API não configurada.';
      return { ok: false, error: this.serverError };
    }

    try {
      const data = await this._fetchJson(`${baseUrl}/health.php`, {}, 5000);

      this.serverOnline = true;
      this.serverError = null;
      this.serverDatabaseName = data.database || data.server || 'MySQL (InfinityFree)';
      this.serverLastSync = new Date().toISOString();
      return { ok: true, data };
    } catch (err) {
      this.serverOnline = false;
      this.serverError = err.message || 'Falha na conexão';
      return { ok: false, error: this.serverError };
    }
  }

  async pushUserToServer(userData) {
    if (!this.serverConfig.isEnabled() || !userData) return false;
    const baseUrl = this.serverConfig.getUrl();
    try {
      const payload = Object.assign({}, userData);
      delete payload._pendingSync;
      await this._fetchJson(`${baseUrl}/users.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 5000);
      userData._pendingSync = false;
      this.serverOnline = true;
      this.serverError = null;
      this.saveUsers();
      return true;
    } catch (e) {
      this.serverOnline = false;
      this.serverError = e.message;
      console.warn('Servidor indisponível no momento, usuário salvo para sincronização:', e.message);
      return false;
    }
  }

  async pushQuoteToServer(quoteData) {
    if (!this.serverConfig.isEnabled() || !quoteData) return false;
    const baseUrl = this.serverConfig.getUrl();
    try {
      const payload = Object.assign({}, quoteData);
      delete payload._pendingSync;
      await this._fetchJson(`${baseUrl}/quotes.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 6000);
      quoteData._pendingSync = false;
      this.serverOnline = true;
      this.serverError = null;
      this.saveQuotes();
      return true;
    } catch (e) {
      this.serverOnline = false;
      this.serverError = e.message;
      console.warn('Servidor indisponível no momento, cotação salva para sincronização:', e.message);
      return false;
    }
  }

  async updateQuoteOnServer(quoteId, updates) {
    if (window.FirebaseDB && window.FirebaseDB.isAvailable()) {
      window.FirebaseDB.updateQuote(quoteId, updates).catch(() => {});
    }
    if (!this.serverConfig.isEnabled()) return false;
    const baseUrl = this.serverConfig.getUrl();
    try {
      await this._fetchJson(`${baseUrl}/quotes.php?id=${encodeURIComponent(quoteId)}&_method=PUT`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      }, 5000);
      this.serverOnline = true;
      this.serverError = null;
      return true;
    } catch (e) {
      console.warn('Erro ao atualizar cotação no servidor:', e.message);
      return false;
    }
  }

  async updateUserOnServer(userId, updates) {
    if (!this.serverConfig.isEnabled()) return false;
    const baseUrl = this.serverConfig.getUrl();
    try {
      await this._fetchJson(`${baseUrl}/users.php?id=${encodeURIComponent(userId)}&_method=PUT`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      }, 5000);
      this.serverOnline = true;
      this.serverError = null;
      return true;
    } catch (e) {
      console.warn('Erro ao atualizar usuário no servidor:', e.message);
      return false;
    }
  }

  async deleteUserOnServer(userId) {
    if (!this.serverConfig.isEnabled()) return false;
    const baseUrl = this.serverConfig.getUrl();
    try {
      await this._fetchJson(`${baseUrl}/users.php?id=${encodeURIComponent(userId)}&_method=DELETE`, {
        method: 'POST'
      }, 5000);
      this.serverOnline = true;
      return true;
    } catch (e) {
      console.warn('Erro ao excluir usuário no servidor:', e.message);
      return false;
    }
  }

  async deleteQuoteOnServer(quoteId) {
    if (!this.serverConfig.isEnabled()) return false;
    const baseUrl = this.serverConfig.getUrl();
    try {
      await this._fetchJson(`${baseUrl}/quotes.php?id=${encodeURIComponent(quoteId)}&_method=DELETE`, {
        method: 'POST'
      }, 5000);
      this.serverOnline = true;
      return true;
    } catch (e) {
      console.warn('Erro ao excluir cotação no servidor:', e.message);
      return false;
    }
  }

  async pushMessageToServer(msgData) {
    if (!this.serverConfig.isEnabled() || !msgData) return false;
    const baseUrl = this.serverConfig.getUrl();
    try {
      const payload = Object.assign({}, msgData);
      delete payload._pendingSync;
      await this._fetchJson(`${baseUrl}/messages.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 5000);
      msgData._pendingSync = false;
      this.serverOnline = true;
      this.saveMessages();
      return true;
    } catch (e) {
      console.warn('Servidor indisponível no momento para salvar mensagem:', e.message);
      return false;
    }
  }

  ensureAdminUser() {
    const staticData = getStaticSource();
    const adminCreds = staticData.ADMIN_CREDENTIALS;

    // Remove qualquer outro admin legado e garante apenas o administrador oficial
    this.users = this.users.filter(u => u && (u.role !== 'admin' || (u.email && u.email.toLowerCase() === adminCreds.email.toLowerCase())));
    const existingAdmin = this.users.find(u => u && u.email && u.email.toLowerCase() === adminCreds.email.toLowerCase());
    if (existingAdmin) {
      existingAdmin.name = adminCreds.name;
      existingAdmin.password = adminCreds.password;
      existingAdmin.role = 'admin';
      existingAdmin.company = adminCreds.company;
    } else {
      this.users.unshift({
        id: 'user_admin_top10',
        name: adminCreds.name,
        email: adminCreds.email,
        password: adminCreds.password,
        phone: '+55 11 3200-4000',
        company: adminCreds.company,
        role: 'admin',
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'
      });
    }
  }

  syncUsersFromQuotes() {
    let changed = false;
    const staticData = getStaticSource();
    const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();

    (this.quotes || []).forEach(q => {
      const qEmail = (q.clientEmail || '').trim().toLowerCase();
      if (!qEmail || qEmail === adminEmail) return;

      let existing = this.users.find(u => u && u.email && u.email.toLowerCase() === qEmail);
      if (!existing) {
        const newUser = {
          id: q.clientId && !q.clientId.startsWith('guest_') ? q.clientId : 'user_cli_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
          name: q.clientName || qEmail.split('@')[0],
          email: qEmail,
          phone: q.clientPhone || '',
          company: '',
          cpfCnpj: '',
          password: 'cli' + Math.floor(1000 + Math.random() * 9000),
          role: 'client',
          avatar: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(q.clientName || qEmail)}`,
          createdAt: q.createdAt || new Date().toISOString()
        };
        this.users.push(newUser);
        if (q.clientId !== newUser.id) {
          q.clientId = newUser.id;
        }
        changed = true;
      } else {
        if (q.clientId && q.clientId.startsWith('guest_')) {
          q.clientId = existing.id;
          changed = true;
        }
        if (!existing.phone && q.clientPhone) {
          existing.phone = q.clientPhone;
          changed = true;
        }
      }
    });

    if (changed) {
      this.saveUsers();
      this.saveQuotes();
    }
  }

  getQuotesForUser(userOrId) {
    const userId = typeof userOrId === 'string' ? userOrId : userOrId?.id;
    const userEmail = typeof userOrId === 'object' ? (userOrId?.email || '').toLowerCase() : '';
    return (this.quotes || []).filter(q => {
      if (q.clientId && q.clientId === userId) return true;
      if (userEmail && q.clientEmail && q.clientEmail.toLowerCase() === userEmail) return true;
      return false;
    });
  }

  saveUsers() {
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(this.users));
    this.notifyListeners();
  }

  saveQuotes() {
    localStorage.setItem(STORAGE_KEYS.QUOTES, JSON.stringify(this.quotes));
    this.notifyListeners();
  }

  saveCurrentUser() {
    if (this.currentUser) {
      localStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(this.currentUser));
    } else {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    }
    this.notifyListeners();
  }

  saveNotifications() {
    localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(this.notifications));
    this.notifyListeners();
  }

  saveMessages() {
    localStorage.setItem(STORAGE_KEYS.MESSAGES, JSON.stringify(this.messages));
    this.notifyListeners();
  }

  saveAdminPhones() {
    localStorage.setItem(STORAGE_KEYS.ADMIN_PHONES, JSON.stringify(this.adminPhones));
    this.notifyListeners();
  }

  savePhoneAlerts() {
    localStorage.setItem(STORAGE_KEYS.PHONE_ALERTS, JSON.stringify(this.phoneAlerts));
    this.notifyListeners();
  }

  saveTempCache() {
    localStorage.setItem(STORAGE_KEYS.TEMP_CACHE, JSON.stringify(this.tempCache));
  }

  getAdminPhones() {
    return this.adminPhones || [];
  }

  addAdminPhone(phoneData) {
    if (!phoneData.number || !phoneData.number.trim()) {
      throw new Error('Informe um número de telefone válido.');
    }
    const newPhone = {
      id: 'phone_admin_' + Date.now(),
      name: (phoneData.name || 'Telefone Administrador').trim(),
      number: phoneData.number.trim(),
      whatsapp: phoneData.whatsapp !== false,
      sms: phoneData.sms !== false,
      active: true
    };
    this.adminPhones.push(newPhone);
    this.saveAdminPhones();
    return newPhone;
  }

  toggleAdminPhone(id) {
    const phone = this.adminPhones.find(p => p.id === id);
    if (!phone) return;
    phone.active = !phone.active;
    this.saveAdminPhones();
  }

  deleteAdminPhone(id) {
    if (this.adminPhones.length <= 1) {
      throw new Error('É necessário manter pelo menos um telefone de administrador cadastrado.');
    }
    this.adminPhones = this.adminPhones.filter(p => p.id !== id);
    this.saveAdminPhones();
  }

  getPhoneAlertsLog() {
    return this.phoneAlerts || [];
  }

  clearPhoneAlertsLog() {
    this.phoneAlerts = [];
    this.savePhoneAlerts();
  }

  getAdminWebhookUrl() {
    return localStorage.getItem(STORAGE_KEYS.ADMIN_WEBHOOK) || '';
  }

  setAdminWebhookUrl(url) {
    if (url && url.trim()) {
      localStorage.setItem(STORAGE_KEYS.ADMIN_WEBHOOK, url.trim());
    } else {
      localStorage.removeItem(STORAGE_KEYS.ADMIN_WEBHOOK);
    }
  }

  notifyAdminPhones(quote, eventType = 'quote_created') {
    const activePhones = (this.adminPhones || []).filter(p => p.active);
    if (activePhones.length === 0) return [];

    const isReanalysis = eventType === 'reanalysis_requested';
    const isTest = eventType === 'test_alert';
    const modalidadeTexto = (quote.modality === 'aereo') ? 'AÉREO PRIORITÁRIO' : 'RODOVIÁRIO EXPRESSO';
    const clientContact = quote.clientPhone ? `${quote.clientPhone} (${quote.clientEmail || ''})` : (quote.clientEmail || 'Não informado');

    let titleHeader = '📦 NOVA SOLICITAÇÃO DE FRETE - TOP10 CARGAS';
    if (isReanalysis) titleHeader = '🔄 REANÁLISE SOLICITADA - TOP10 CARGAS';
    if (isTest) titleHeader = '🧪 TESTE DE ALERTA TELEFÔNICO - TOP10 CARGAS';

    const messageText = `${titleHeader}\n\n` +
      `📌 Código: ${quote.id}\n` +
      `🚚 Modalidade: ${modalidadeTexto}\n` +
      `👤 Cliente: ${quote.clientName}\n` +
      `📞 Contato: ${clientContact}\n` +
      `📍 Origem: ${quote.origin}\n` +
      `🎯 Destino: ${quote.destination}\n` +
      `📦 Volumes: ${quote.packageCount} volume(s) • ${quote.weight} kg\n` +
      (quote.dimensions ? `📐 Medidas: ${quote.dimensions.length}x${quote.dimensions.width}x${quote.dimensions.height} cm\n` : '') +
      (quote.description ? `📝 Mercadoria: ${quote.description}\n` : '') +
      (quote.declaredValue ? `💰 Valor Declarado: R$ ${parseFloat(quote.declaredValue).toFixed(2)}\n` : '') +
      (isReanalysis && quote.reanalysisNotes ? `💬 Nota do Cliente: "${quote.reanalysisNotes}"\n` : '') +
      `⏰ Data/Hora: ${new Date().toLocaleString('pt-BR')}\n\n` +
      `🔗 Acesse para emitir proposta: https://top10cargas.com`;

    const alertsCreated = [];

    activePhones.forEach(phone => {
      const cleanDigits = phone.number.replace(/\D/g, '');
      const encodedMsg = encodeURIComponent(messageText);
      const whatsappUrl = `https://wa.me/${cleanDigits}?text=${encodedMsg}`;
      const smsUrl = `sms:${cleanDigits}?body=${encodedMsg}`;

      const alert = {
        id: 'palert_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        quoteId: quote.id,
        eventType,
        phoneId: phone.id,
        phoneName: phone.name,
        phoneNumber: phone.number,
        clientName: quote.clientName,
        clientPhone: quote.clientPhone || '',
        message: messageText,
        whatsappUrl,
        smsUrl,
        timestamp: new Date().toISOString(),
        status: 'ENVIADO'
      };

      this.phoneAlerts.unshift(alert);
      alertsCreated.push(alert);
    });

    if (this.phoneAlerts.length > this.retentionConfig.maxAlertsHistory) {
      this.phoneAlerts = this.phoneAlerts.slice(0, this.retentionConfig.maxAlertsHistory);
    }

    this.savePhoneAlerts();

    // Disparo em background para Webhook / Gateway de WhatsApp e SMS se configurado
    const webhookUrl = this.getAdminWebhookUrl();
    if (webhookUrl) {
      try {
        fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: eventType,
            quoteId: quote.id,
            timestamp: new Date().toISOString(),
            message: messageText,
            adminPhones: activePhones.map(p => ({
              id: p.id,
              name: p.name,
              number: p.number,
              whatsapp: p.whatsapp,
              sms: p.sms
            })),
            quote: {
              id: quote.id,
              clientName: quote.clientName,
              clientPhone: quote.clientPhone,
              clientEmail: quote.clientEmail,
              origin: quote.origin,
              destination: quote.destination,
              modality: quote.modality,
              packageCount: quote.packageCount,
              weight: quote.weight,
              dimensions: quote.dimensions,
              declaredValue: quote.declaredValue,
              isFragile: quote.isFragile,
              packageImage: quote.packageImage ? true : false
            }
          })
        }).catch(err => {
          console.warn('Falha no webhook de notificação telefônica:', err);
        });
      } catch (e) {
        console.warn('Erro ao disparar webhook:', e);
      }
    }

    return alertsCreated;
  }

  subscribe(listener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  notifyListeners() {
    this.listeners.forEach(fn => fn(this));
  }

  // ========================================================
  // REQUISITO 2: ENGINE DE PAGINAÇÃO & CARGA DIFERIDA
  // ========================================================

  /**
   * Helper genérico para paginar qualquer array de dados na memória.
   * Retorna os itens fatiados e os metadados de controle de página.
   */
  paginate(items = [], page = 1, pageSize = 10) {
    const totalItems = items.length;
    const safePageSize = Math.max(1, parseInt(pageSize, 10) || 10);
    const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
    const safePage = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
    const startIndex = (safePage - 1) * safePageSize;
    const endIndex = Math.min(startIndex + safePageSize, totalItems);
    const paginatedItems = items.slice(startIndex, endIndex);

    return {
      items: paginatedItems,
      totalItems,
      totalPages,
      currentPage: safePage,
      pageSize: safePageSize,
      startIndex,
      endIndex,
      hasNextPage: safePage < totalPages,
      hasPrevPage: safePage > 1
    };
  }

  /**
   * Obtém cotações paginadas com filtros de busca, status, cliente e ordenação.
   */
  getPaginatedQuotes({
    page = 1,
    pageSize = 10,
    status = 'ALL',
    search = '',
    clientId = null,
    sortBy = 'createdAt',
    sortOrder = 'desc'
  } = {}) {
    let result = [...this.quotes];

    if (clientId) {
      result = result.filter(q => q.clientId === clientId);
    }

    if (status && status !== 'ALL') {
      result = result.filter(q => q.status === status);
    }

    const cleanSearch = (search || '').toLowerCase().trim();
    if (cleanSearch) {
      result = result.filter(q =>
        (q.id && q.id.toLowerCase().includes(cleanSearch)) ||
        (q.clientName && q.clientName.toLowerCase().includes(cleanSearch)) ||
        (q.clientEmail && q.clientEmail.toLowerCase().includes(cleanSearch)) ||
        (q.origin && q.origin.toLowerCase().includes(cleanSearch)) ||
        (q.destination && q.destination.toLowerCase().includes(cleanSearch)) ||
        (q.description && q.description.toLowerCase().includes(cleanSearch))
      );
    }

    // Ordenação
    result.sort((a, b) => {
      let valA = a[sortBy];
      let valB = b[sortBy];
      if (sortBy === 'createdAt') {
        valA = new Date(valA || 0).getTime();
        valB = new Date(valB || 0).getTime();
      }
      if (sortOrder === 'desc') {
        return valB > valA ? 1 : valB < valA ? -1 : 0;
      }
      return valA > valB ? 1 : valA < valB ? -1 : 0;
    });

    return this.paginate(result, page, pageSize);
  }

  /**
   * Carga diferida / Paginação de mensagens de chat entre dois usuários.
   * Suporta carregar os lotes mais recentes ou anteriores para histórico fluido.
   */
  getPaginatedMessages(userId1, userId2, { limit = 20, offset = 0 } = {}) {
    if (!userId1 || !userId2) {
      return { messages: [], total: 0, hasMore: false, remaining: 0 };
    }

    const all = this.getMessagesBetween(userId1, userId2);
    const total = all.length;
    const safeLimit = Math.max(1, parseInt(limit, 10) || 20);
    const safeOffset = Math.max(0, parseInt(offset, 10) || 0);

    // No chat, exibimos os mais recentes primeiro. Se offset = 0, pegamos os últimos 'limit'
    const startIndex = Math.max(0, total - safeLimit - safeOffset);
    const endIndex = Math.max(0, total - safeOffset);
    const slice = all.slice(startIndex, endIndex);
    const remaining = startIndex;

    return {
      messages: slice,
      total,
      hasMore: remaining > 0,
      remaining,
      limit: safeLimit,
      offset: safeOffset
    };
  }

  /**
   * Paginação do log de alertas telefônicos do painel administrativo.
   */
  getPaginatedPhoneAlerts({ page = 1, pageSize = 10, search = '' } = {}) {
    let list = [...this.phoneAlerts];
    const clean = (search || '').toLowerCase().trim();
    if (clean) {
      list = list.filter(a =>
        (a.quoteId && a.quoteId.toLowerCase().includes(clean)) ||
        (a.clientName && a.clientName.toLowerCase().includes(clean)) ||
        (a.phoneNumber && a.phoneNumber.includes(clean)) ||
        (a.phoneName && a.phoneName.toLowerCase().includes(clean))
      );
    }
    return this.paginate(list, page, pageSize);
  }

  /**
   * Paginação para a lista de usuários gerenciados pelo administrador.
   */
  getPaginatedUsers({ page = 1, pageSize = 10, search = '' } = {}) {
    const staticData = getStaticSource();
    const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();
    let list = this.users.filter(u => u && (!u.email || u.email.toLowerCase() !== adminEmail));

    const clean = (search || '').toLowerCase().trim();
    if (clean) {
      list = list.filter(u =>
        (u.name && u.name.toLowerCase().includes(clean)) ||
        (u.email && u.email.toLowerCase().includes(clean)) ||
        (u.company && u.company.toLowerCase().includes(clean)) ||
        (u.phone && u.phone.includes(clean))
      );
    }
    return this.paginate(list, page, pageSize);
  }

  // ========================================================
  // REQUISITO 3: ELIMINAÇÃO PROGRAMADA DE DADOS TEMPORÁRIOS
  // ========================================================

  /**
   * Salva dado temporário com tempo de vida definido (TTL em minutos).
   */
  setTempData(key, value, ttlMinutes = null) {
    const ttl = ttlMinutes || this.retentionConfig.defaultTempTtlMinutes;
    this.tempCache[key] = {
      value,
      createdAt: Date.now(),
      expiresAt: Date.now() + ttl * 60 * 1000
    };
    this.saveTempCache();
  }

  /**
   * Recupera dado temporário respeitando o TTL.
   */
  getTempData(key) {
    const entry = this.tempCache[key];
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      delete this.tempCache[key];
      this.saveTempCache();
      return null;
    }
    return entry.value;
  }

  /**
   * Remove explicitamente uma chave do cache temporário.
   */
  removeTempData(key) {
    if (this.tempCache[key]) {
      delete this.tempCache[key];
      this.saveTempCache();
    }
  }

  /**
   * Rotina central de limpeza e eliminação de dados temporários expirados.
   * Pode ser executada manualmente ou pelo agendador em segundo plano.
   */
  cleanupTemporaryData(options = {}) {
    const now = Date.now();
    let resetCodesRemoved = 0;
    let tempCacheRemoved = 0;
    let notificationsRemoved = 0;
    let alertsRemoved = 0;
    let guestQuotesRemoved = 0;

    // 1. Limpeza de códigos de recuperação de senha expirados
    if (this.resetCodes && typeof this.resetCodes === 'object') {
      Object.keys(this.resetCodes).forEach(emailKey => {
        const item = this.resetCodes[emailKey];
        if (!item || !item.expires || now > item.expires) {
          delete this.resetCodes[emailKey];
          resetCodesRemoved++;
        }
      });
    }

    // 2. Limpeza de itens expirados do cache temporário
    if (this.tempCache && typeof this.tempCache === 'object') {
      let cacheChanged = false;
      Object.keys(this.tempCache).forEach(key => {
        const item = this.tempCache[key];
        if (!item || !item.expiresAt || now > item.expiresAt) {
          delete this.tempCache[key];
          tempCacheRemoved++;
          cacheChanged = true;
        }
      });
      if (cacheChanged) {
        this.saveTempCache();
      }
    }

    // 3. Limpeza de notificações antigas já lidas (retenção configurada em dias)
    const notifMaxAgeMs = (options.readNotificationsTtlDays || this.retentionConfig.readNotificationsTtlDays) * 24 * 3600 * 1000;
    const initialNotifCount = this.notifications.length;
    this.notifications = this.notifications.filter(n => {
      if (!n.read) return true;
      const notifAge = now - new Date(n.createdAt || 0).getTime();
      return notifAge <= notifMaxAgeMs;
    });
    notificationsRemoved = initialNotifCount - this.notifications.length;
    if (notificationsRemoved > 0) {
      this.saveNotifications();
    }

    // 4. Limpeza de alertas de teste e poda do log telefônico
    const testAlertMaxAgeMs = (options.testAlertsTtlHours || this.retentionConfig.testAlertsTtlHours) * 3600 * 1000;
    const initialAlertsCount = this.phoneAlerts.length;
    this.phoneAlerts = this.phoneAlerts.filter(a => {
      if (a.eventType === 'test_alert') {
        const age = now - new Date(a.timestamp || 0).getTime();
        return age <= testAlertMaxAgeMs;
      }
      return true;
    });

    if (this.phoneAlerts.length > this.retentionConfig.maxAlertsHistory) {
      this.phoneAlerts = this.phoneAlerts.slice(0, this.retentionConfig.maxAlertsHistory);
    }
    alertsRemoved = initialAlertsCount - this.phoneAlerts.length;
    if (alertsRemoved > 0) {
      this.savePhoneAlerts();
    }

    // 5. Limpeza de cotações temporárias/abandonadas de visitantes (guest_)
    if (options.cleanupGuestQuotes) {
      const guestTtlMs = (options.guestQuoteTtlDays || this.retentionConfig.guestQuoteTtlDays) * 24 * 3600 * 1000;
      const initialQuotesCount = this.quotes.length;
      this.quotes = this.quotes.filter(q => {
        const isGuest = q.clientId && q.clientId.startsWith('guest_');
        const isPending = q.status === 'PENDIENTE_ANALISIS';
        if (isGuest && isPending) {
          const age = now - new Date(q.createdAt || 0).getTime();
          return age <= guestTtlMs;
        }
        return true;
      });
      guestQuotesRemoved = initialQuotesCount - this.quotes.length;
      if (guestQuotesRemoved > 0) {
        this.saveQuotes();
      }
    }

    const totalRemoved = resetCodesRemoved + tempCacheRemoved + notificationsRemoved + alertsRemoved + guestQuotesRemoved;

    this.lastCleanup = {
      timestamp: new Date().toISOString(),
      stats: {
        resetCodesRemoved,
        tempCacheRemoved,
        notificationsRemoved,
        alertsRemoved,
        guestQuotesRemoved,
        totalRemoved
      }
    };

    localStorage.setItem(STORAGE_KEYS.LAST_CLEANUP, JSON.stringify(this.lastCleanup));

    if (totalRemoved > 0) {
      this.notifyListeners();
    }

    return this.lastCleanup;
  }

  /**
   * Inicia o agendamento contínuo em segundo plano da limpeza de dados temporários.
   * @param {number} intervalMinutes - Intervalo em minutos (padrão 5 minutos)
   */
  startTemporaryDataCleanupSchedule(intervalMinutes = 5) {
    if (this.cleanupIntervalId) {
      clearInterval(this.cleanupIntervalId);
    }

    // Execução inicial ao subir a aplicação
    this.cleanupTemporaryData();

    // Execução recorrente programada
    const intervalMs = Math.max(1, intervalMinutes) * 60 * 1000;
    this.cleanupIntervalId = setInterval(() => {
      this.cleanupTemporaryData();
    }, intervalMs);
  }

  stopTemporaryDataCleanupSchedule() {
    if (this.cleanupIntervalId) {
      clearInterval(this.cleanupIntervalId);
      this.cleanupIntervalId = null;
    }
  }

  getLastCleanupInfo() {
    return this.lastCleanup;
  }

  // ========================================================
  // AUTENTICAÇÃO E USUÁRIOS
  // ========================================================
  register(userData) {
    const cleanEmail = (userData.email || '').trim().toLowerCase();
    const cleanCpfCnpj = (userData.cpfCnpj || '').replace(/\D/g, '');
    const cleanPassword = (userData.password || '').trim();

    if (!cleanEmail) {
      throw new Error('Informe um e-mail válido para o cadastro.');
    }
    if (!cleanPassword || cleanPassword.length < 4) {
      throw new Error('A senha deve ter no mínimo 4 caracteres.');
    }

    const existing = this.users.find(u => {
      if (!u) return false;
      const uEmail = (u.email || '').trim().toLowerCase();
      if (uEmail && uEmail === cleanEmail) return true;
      if (cleanCpfCnpj && u.cpfCnpj) {
        const uCpf = String(u.cpfCnpj).replace(/\D/g, '');
        if (uCpf && uCpf === cleanCpfCnpj) return true;
      }
      return false;
    });

    if (existing) {
      throw new Error('Já existe uma conta cadastrada com este e-mail ou CPF/CNPJ.');
    }

    const nowIso = new Date().toISOString();
    const newUser = {
      id: 'user_' + Date.now(),
      name: (userData.name || '').trim(),
      email: (userData.email || '').trim(),
      password: (userData.password || '').trim(),
      phone: (userData.phone || '').trim(),
      company: (userData.company || '').trim(),
      cpfCnpj: (userData.cpfCnpj || '').trim(),
      role: 'client',
      avatar: userData.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(userData.name || 'Cliente')}`,
      createdAt: nowIso,
      updatedAt: nowIso,
      _pendingSync: true
    };

    this.users.push(newUser);
    this.saveUsers();
    this.currentUser = newUser;
    this.saveCurrentUser();
    this.pushUserToServer(newUser);
    // Sincronizar com Firebase (apenas se habilitado)
    if (window.FirebaseDB && window.FirebaseDB.isAvailable()) {
      window.FirebaseDB.saveUser(newUser).catch(() => {});
    }
    return newUser;
  }

  login(identifier, password) {
    if (!identifier || !password) {
      throw new Error('Preencha seu e-mail / CPF e a sua senha.');
    }

    const staticData = getStaticSource();
    const adminCreds = staticData.ADMIN_CREDENTIALS;
    const cleanInput = String(identifier).trim().toLowerCase();
    const digitsOnly = String(identifier).replace(/\D/g, '');
    const cleanPass = String(password).trim();

    // Verificação estrita para administrador
    if (cleanInput === adminCreds.email.toLowerCase()) {
      if (password !== adminCreds.password && cleanPass !== adminCreds.password.trim()) {
        throw new Error('Senha incorreta para a conta de administrador.');
      }
      const adminUser = this.users.find(u => u && u.email && u.email.toLowerCase() === adminCreds.email.toLowerCase());
      this.currentUser = adminUser;
      this.saveCurrentUser();
      return adminUser;
    }

    // Verificação para clientes por E-mail, CPF/CNPJ ou Telefone
    const user = this.users.find(u => {
      if (!u) return false;
      const uEmail = (u.email || '').trim().toLowerCase();
      if (uEmail && uEmail === cleanInput) return true;

      if (digitsOnly.length >= 8) {
        const uCpf = (u.cpfCnpj || '').replace(/\D/g, '');
        if (uCpf && uCpf === digitsOnly) return true;

        const uPhone = (u.phone || '').replace(/\D/g, '');
        if (uPhone && uPhone === digitsOnly) return true;
      }
      return false;
    });

    if (!user) {
      throw new Error('Conta não encontrada. Verifique seu e-mail, CPF/CNPJ ou cadastre-se.');
    }

    const userPass = String(user.password || '');
    if (userPass !== password && userPass.trim() !== cleanPass) {
      throw new Error('Senha incorreta. Verifique sua senha e tente novamente.');
    }

    this.currentUser = user;
    this.saveCurrentUser();
    return user;
  }

  logout() {
    this.currentUser = null;
    this.saveCurrentUser();
  }

  switchRole(role) {
    const staticData = getStaticSource();
    if (role === 'client') {
      const client = this.users.find(u => u.role === 'client') || staticData.DEFAULT_USERS[1];
      this.currentUser = client;
      this.saveCurrentUser();
    } else if (role === 'guest') {
      this.currentUser = null;
      this.saveCurrentUser();
    }
  }

  // ========================================================
  // NOTIFICAÇÕES
  // ========================================================
  addNotification(targetUserId, title, message, quoteId = null, type = 'info') {
    const notif = {
      id: 'notif_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      targetUserId,
      title,
      message,
      quoteId,
      type,
      read: false,
      createdAt: new Date().toISOString()
    };
    this.notifications.unshift(notif);
    this.saveNotifications();
    return notif;
  }

  getNotificationsForUser(user) {
    if (!user) return [];
    if (user.role === 'admin') {
      return this.notifications.filter(n => n.targetUserId === 'all_admins' || n.targetUserId === user.id);
    }
    return this.notifications.filter(n => n.targetUserId === user.id);
  }

  markAllNotificationsRead(user) {
    if (!user) return;
    this.notifications.forEach(n => {
      if ((user.role === 'admin' && (n.targetUserId === 'all_admins' || n.targetUserId === user.id)) ||
          (user.role === 'client' && n.targetUserId === user.id)) {
        n.read = true;
      }
    });
    this.saveNotifications();
  }

  // ========================================================
  // COTAÇÕES E SERVIÇOS
  // ========================================================
  createQuote(data) {
    const quoteNumber = Math.floor(1000 + Math.random() * 9000);
    const quoteId = `COT-${quoteNumber}`;

    const cleanEmail = (data.contactEmail || (this.currentUser ? this.currentUser.email : '') || '').trim().toLowerCase();
    const cleanName = (data.contactName && data.contactName.trim()) || (this.currentUser ? this.currentUser.name : (cleanEmail ? cleanEmail.split('@')[0] : 'Cliente Visitante'));
    const cleanPhone = (data.contactPhone && data.contactPhone.trim()) || (this.currentUser ? this.currentUser.phone : '');

    // Se o cliente informou e-mail e ainda não possui cadastro em this.users, cria automaticamente o usuário
    let clientUser = null;
    if (this.currentUser && this.currentUser.role === 'client') {
      clientUser = this.currentUser;
    } else if (cleanEmail) {
      clientUser = this.users.find(u => u && u.email && u.email.toLowerCase() === cleanEmail);
      if (!clientUser) {
        const nowUserIso = new Date().toISOString();
        clientUser = {
          id: 'user_cli_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          company: '',
          cpfCnpj: '',
          password: 'cli' + Math.floor(1000 + Math.random() * 9000),
          role: 'client',
          avatar: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(cleanName)}`,
          createdAt: nowUserIso,
          updatedAt: nowUserIso,
          _pendingSync: true
        };
        this.users.push(clientUser);
        this.saveUsers();
      } else {
        if (!clientUser.phone && cleanPhone) {
          clientUser.phone = cleanPhone;
          clientUser._pendingSync = true;
          this.saveUsers();
        }
      }
    }

    const clientId = clientUser ? clientUser.id : (this.currentUser ? this.currentUser.id : 'guest_' + Date.now());
    const nowQuoteIso = new Date().toISOString();

    const newQuote = {
      id: quoteId,
      clientId: clientId,
      clientName: cleanName,
      clientEmail: cleanEmail,
      clientPhone: cleanPhone,
      createdAt: nowQuoteIso,
      updatedAt: nowQuoteIso,
      modality: data.modality || 'rodoviario',
      dimensions: {
        length: parseFloat(data.length) || 0,
        width: parseFloat(data.width) || 0,
        height: parseFloat(data.height) || 0,
        volumeCm3: (parseFloat(data.length) || 0) * (parseFloat(data.width) || 0) * (parseFloat(data.height) || 0)
      },
      weight: parseFloat(data.weight) || 0,
      packageImage: data.packageImage || null,
      origin: data.origin,
      destination: data.destination,
      packageCount: parseInt(data.packageCount, 10) || 1,
      description: data.description || 'Sem descrição detalhada',
      isFragile: !!data.isFragile,
      declaredValue: parseFloat(data.declaredValue) || 0,
      status: 'PENDIENTE_ANALISIS',
      deliveryStage: 'cotacao',
      proposal: null,
      _pendingSync: true,
      history: [
        {
          date: nowQuoteIso,
          action: 'Solicitação criada',
          user: this.currentUser ? this.currentUser.name : 'Cliente',
          note: 'Cotação de envio sujeita a análise'
        }
      ]
    };

    this.quotes.unshift(newQuote);
    this.saveQuotes();

    if (clientUser) {
      this.pushUserToServer(clientUser).then(() => this.pushQuoteToServer(newQuote));
    } else {
      this.pushQuoteToServer(newQuote);
    }

    // Sincronizar com Firebase em tempo real
    if (window.FirebaseDB && window.FirebaseDB.isAvailable()) {
      if (clientUser) {
        window.FirebaseDB.saveUser(clientUser).catch(() => {});
      }
      window.FirebaseDB.saveQuote(newQuote).catch(() => {});
    }

    const modalidadeTexto = newQuote.modality === 'aereo' ? 'Aéreo' : 'Rodoviário';
    this.addNotification(
      'all_admins',
      'Nova Cotação com Imagem',
      `O cliente ${newQuote.clientName} enviou a cotação ${quoteId} com foto da embalagem para análise (${modalidadeTexto}).`,
      quoteId,
      'quote_created'
    );

    this.notifyAdminPhones(newQuote, 'quote_created');
    return newQuote;
  }

  sendProposal(quoteId, proposalData) {
    const quote = this.quotes.find(q => q.id === quoteId);
    if (!quote) throw new Error('Cotação não encontrada');

    quote.status = 'PROPUESTA_ENVIADA';
    quote.proposal = {
      price: parseFloat(proposalData.price) || 0,
      currency: 'BRL',
      estimatedTime: proposalData.estimatedTime || 'A combinar',
      notes: proposalData.notes || '',
      breakdown: {
        base: parseFloat(proposalData.base) || parseFloat(proposalData.price) || 0,
        insurance: parseFloat(proposalData.insurance) || 0,
        packaging: parseFloat(proposalData.packaging) || 0
      },
      sentAt: new Date().toISOString()
    };

    quote.history.push({
      date: new Date().toISOString(),
      action: 'Proposta enviada pela Administração',
      user: this.currentUser ? this.currentUser.name : 'Top 10 Cargas',
      note: `Proposta de frete emitida no valor de R$ ${quote.proposal.price.toFixed(2)}. Prazo: ${quote.proposal.estimatedTime}`
    });

    quote.updatedAt = new Date().toISOString();
    this.saveQuotes();
    this.updateQuoteOnServer(quote.id, {
      status: quote.status,
      deliveryStage: quote.deliveryStage,
      proposal: quote.proposal,
      history: quote.history,
      updatedAt: quote.updatedAt
    });

    this.addNotification(
      quote.clientId,
      'Proposta de Frete Disponível',
      `Sua cotação ${quote.id} foi analisada com base na foto e medidas da embalagem. Valor proposto: R$ ${quote.proposal.price.toFixed(2)}.`,
      quote.id,
      'proposal_sent'
    );

    return quote;
  }

  acceptProposal(quoteId, clientNotes = '') {
    const quote = this.quotes.find(q => q.id === quoteId);
    if (!quote) throw new Error('Cotação não encontrada');

    quote.status = 'ACEPTADA';
    quote.deliveryStage = 'aguardando_coleta';
    quote.clientDecisionDate = new Date().toISOString();
    quote.clientNotes = clientNotes;

    quote.history.push({
      date: new Date().toISOString(),
      action: 'Proposta Aceita pelo Cliente',
      user: this.currentUser ? this.currentUser.name : 'Cliente',
      note: 'O cliente aceitou a proposta. Envio aguardando agendamento de coleta no remetente.'
    });

    quote.updatedAt = new Date().toISOString();
    this.saveQuotes();
    this.updateQuoteOnServer(quote.id, {
      status: quote.status,
      deliveryStage: quote.deliveryStage,
      clientDecisionDate: quote.clientDecisionDate,
      clientNotes: quote.clientNotes,
      proposal: quote.proposal,
      history: quote.history,
      updatedAt: quote.updatedAt
    });

    this.addNotification(
      'all_admins',
      'Proposta Aprovada pelo Cliente!',
      `O cliente ${quote.clientName} ACEITOU a cotação ${quote.id}. O envio está pronto para agendamento de coleta.`,
      quote.id,
      'proposal_accepted'
    );

    return quote;
  }

  denyProposal(quoteId, reason = '') {
    const quote = this.quotes.find(q => q.id === quoteId);
    if (!quote) throw new Error('Cotação não encontrada');

    quote.status = 'DENEGADA';
    quote.deliveryStage = 'cancelado';
    quote.clientDecisionDate = new Date().toISOString();
    quote.denialReason = reason || 'Sem justificativa informada';

    quote.history.push({
      date: new Date().toISOString(),
      action: 'Proposta Recusada pelo Cliente',
      user: this.currentUser ? this.currentUser.name : 'Cliente',
      note: reason ? `Motivo da recusa: ${reason}` : 'O cliente recusou a proposta comercial.'
    });

    quote.updatedAt = new Date().toISOString();
    this.saveQuotes();
    this.updateQuoteOnServer(quote.id, {
      status: quote.status,
      deliveryStage: quote.deliveryStage,
      clientDecisionDate: quote.clientDecisionDate,
      denialReason: quote.denialReason,
      proposal: quote.proposal,
      history: quote.history,
      updatedAt: quote.updatedAt
    });

    this.addNotification(
      'all_admins',
      'Proposta Recusada',
      `O cliente ${quote.clientName} recusou a proposta da cotação ${quote.id}. Motivo: ${quote.denialReason}`,
      quote.id,
      'proposal_denied'
    );

    return quote;
  }

  requestReanalysis(quoteId, feedbackNotes) {
    const quote = this.quotes.find(q => q.id === quoteId);
    if (!quote) throw new Error('Cotação não encontrada');

    quote.status = 'REANALISIS_SOLICITADO';
    quote.reanalysisNotes = feedbackNotes;

    quote.history.push({
      date: new Date().toISOString(),
      action: 'Reanálise Solicitada pelo Cliente',
      user: this.currentUser ? this.currentUser.name : 'Cliente',
      note: `Solicitação de reanálise: "${feedbackNotes}"`
    });

    quote.updatedAt = new Date().toISOString();
    this.saveQuotes();
    this.updateQuoteOnServer(quote.id, {
      status: quote.status,
      deliveryStage: quote.deliveryStage,
      reanalysisNotes: quote.reanalysisNotes,
      proposal: quote.proposal,
      history: quote.history,
      updatedAt: quote.updatedAt
    });

    this.addNotification(
      'all_admins',
      'Pedido de Reanálise Recebido',
      `O cliente ${quote.clientName} solicitou nova análise para a cotação ${quote.id}: "${feedbackNotes}".`,
      quote.id,
      'reanalysis_requested'
    );

    this.notifyAdminPhones(quote, 'reanalysis_requested');
    return quote;
  }

  updateDeliveryStage(quoteId, newStage, note = '') {
    const quote = this.quotes.find(q => q.id === quoteId);
    if (!quote) throw new Error('Cotação não encontrada');

    quote.deliveryStage = newStage;
    let stageTitle = '';
    let defaultNote = '';

    if (newStage === 'aguardando_coleta') {
      stageTitle = 'Aguardando Coleta';
      defaultNote = 'Envio em fila de agendamento com o motorista.';
    } else if (newStage === 'em_transito') {
      stageTitle = 'Carga Coletada & Em Trânsito (A Caminho)';
      defaultNote = 'Mercadoria coletada no remetente e em deslocamento pela malha de transporte.';
    } else if (newStage === 'saiu_entrega') {
      stageTitle = 'Saiu para Entrega ao Destinatário';
      defaultNote = 'O entregador está a caminho do endereço de destino final.';
    } else if (newStage === 'entregue') {
      stageTitle = 'Entrega Concluída com Sucesso';
      defaultNote = 'Mercadoria entregue ao destinatário com comprovante assinado.';
      quote.status = 'COMPLETADO';
      quote.completedAt = new Date().toISOString();
    }

    quote.history.push({
      date: new Date().toISOString(),
      action: `Status de Entrega: ${stageTitle}`,
      user: this.currentUser ? this.currentUser.name : 'Top 10 Cargas',
      note: note || defaultNote
    });

    quote.updatedAt = new Date().toISOString();
    this.saveQuotes();
    this.updateQuoteOnServer(quote.id, {
      status: quote.status,
      deliveryStage: quote.deliveryStage,
      completedAt: quote.completedAt || null,
      proposal: quote.proposal,
      history: quote.history,
      updatedAt: quote.updatedAt
    });

    this.addNotification(
      quote.clientId,
      `Atualização de Envio: ${stageTitle}`,
      `Seu pedido ${quote.id} está com novo status: ${stageTitle}.`,
      quote.id,
      'tracking_update'
    );

    return quote;
  }

  markCompleted(quoteId, note = 'Entrega concluída com sucesso') {
    return this.updateDeliveryStage(quoteId, 'entregue', note);
  }

  resetToDemo() {
    const staticData = getStaticSource();
    this.users = staticData.getInitialUsers();
    this.quotes = staticData.getInitialQuotes();
    this.notifications = [];
    this.messages = staticData.getInitialMessages();
    this.adminPhones = staticData.getInitialAdminPhones();
    this.phoneAlerts = [];
    this.resetCodes = {};
    this.tempCache = {};
    this.currentUser = staticData.DEFAULT_USERS[1];

    this.saveUsers();
    this.saveQuotes();
    this.saveCurrentUser();
    this.saveNotifications();
    this.saveMessages();
    this.saveAdminPhones();
    this.savePhoneAlerts();
    this.saveTempCache();
  }

  // ========================================================
  // RECUPERAÇÃO DE SENHA
  // ========================================================
  generateResetCode(email) {
    const clean = (email || '').trim().toLowerCase();
    const digits = (email || '').replace(/\D/g, '');
    const user = this.users.find(u => {
      if (!u) return false;
      const uEmail = (u.email || '').trim().toLowerCase();
      if (uEmail && uEmail === clean) return true;
      if (digits.length >= 8) {
        const uCpf = (u.cpfCnpj || '').replace(/\D/g, '');
        if (uCpf && uCpf === digits) return true;
      }
      return false;
    });
    if (!user) throw new Error('Nenhuma conta encontrada com este e-mail ou CPF.');
    if (user.role === 'admin') throw new Error('A conta de administrador não pode redefinir senha por aqui.');

    const code = String(Math.floor(100000 + Math.random() * 900000));
    this.resetCodes = this.resetCodes || {};
    const key = (user.email || '').toLowerCase();
    this.resetCodes[key] = {
      code,
      expires: Date.now() + (this.retentionConfig.resetCodeTtlMinutes * 60 * 1000)
    };
    return { code, user };
  }

  resetPassword(email, code, newPassword) {
    this.resetCodes = this.resetCodes || {};
    const clean = (email || '').trim().toLowerCase();
    const entry = this.resetCodes[clean];
    if (!entry) throw new Error('Nenhum código solicitado para este e-mail.');
    if (Date.now() > entry.expires) {
      delete this.resetCodes[clean];
      throw new Error('O código expirou. Solicite um novo.');
    }
    if (entry.code !== (code || '').trim()) {
      throw new Error('Código inválido. Verifique e tente novamente.');
    }
    const user = this.users.find(u => u && (u.email || '').toLowerCase() === clean);
    if (!user) throw new Error('Usuário não encontrado.');
    user.password = (newPassword || '').trim();
    delete this.resetCodes[clean];
    this.saveUsers();
    this.updateUserOnServer(user.id, { password: user.password });
    return user;
  }

  deleteQuote(quoteId) {
    this.quotes = this.quotes.filter(q => q.id !== quoteId);
    this.saveQuotes();
    this.deleteQuoteOnServer(quoteId);
    // Sincronizar deleção com Firebase
    if (window.FirebaseDB && window.FirebaseDB.isAvailable()) {
      window.FirebaseDB.deleteQuote(quoteId).catch(() => {});
    }
  }

  promoteToAdmin(userId) {
    const user = this.users.find(u => u.id === userId);
    if (!user) throw new Error('Usuário não encontrado.');
    user.role = 'admin';
    this.saveUsers();
    this.updateUserOnServer(userId, { role: 'admin' });
  }

  demoteToClient(userId) {
    const user = this.users.find(u => u.id === userId);
    if (!user) throw new Error('Usuário não encontrado.');
    const staticData = getStaticSource();
    if (user.email && user.email.toLowerCase() === staticData.ADMIN_CREDENTIALS.email.toLowerCase()) {
      throw new Error('Não é possível remover o acesso do administrador principal.');
    }
    user.role = 'client';
    this.saveUsers();
    this.updateUserOnServer(userId, { role: 'client' });
  }

  getAllUsers() {
    this.syncUsersFromQuotes();
    const staticData = getStaticSource();
    const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();
    return this.users.filter(u => u && (!u.email || u.email.toLowerCase() !== adminEmail));
  }

  adminUpdatePassword(userId, newPassword) {
    const user = this.users.find(u => u.id === userId);
    if (!user) throw new Error('Usuário não encontrado.');
    const staticData = getStaticSource();
    if (user.email && user.email.toLowerCase() === staticData.ADMIN_CREDENTIALS.email.toLowerCase()) {
      throw new Error('Não é permitido alterar a senha do Administrador Principal por aqui.');
    }
    if (!newPassword || newPassword.length < 4) throw new Error('A nova senha deve ter pelo menos 4 caracteres.');
    user.password = newPassword.trim();
    this.saveUsers();
    this.updateUserOnServer(userId, { password: user.password });
    return user;
  }

  updateUserAvatar(userId, avatarBase64) {
    const user = this.users.find(u => u.id === userId);
    if (!user) throw new Error('Usuário não encontrado.');
    user.avatar = avatarBase64;
    this.saveUsers();
    this.updateUserOnServer(userId, { avatar: avatarBase64 });

    if (this.currentUser && this.currentUser.id === userId) {
      this.currentUser.avatar = avatarBase64;
      this.saveCurrentUser();
    } else {
      this.notifyListeners();
    }
    return user;
  }

  deleteUser(userId) {
    const user = this.users.find(u => u.id === userId);
    if (!user) throw new Error('Usuário não encontrado.');
    const staticData = getStaticSource();
    if ((user.email && user.email.toLowerCase() === staticData.ADMIN_CREDENTIALS.email.toLowerCase()) || user.id === 'user_admin_top10') {
      throw new Error('Não é permitido excluir o Administrador Principal do sistema.');
    }

    this.users = this.users.filter(u => u.id !== userId);
    this.saveUsers();
    this.deleteUserOnServer(userId);
    // Sincronizar deleção com Firebase
    if (window.FirebaseDB && window.FirebaseDB.isAvailable()) {
      window.FirebaseDB.deleteUser(userId).catch(() => {});
    }

    if (this.currentUser && this.currentUser.id === userId) {
      this.logout();
    }
    return true;
  }

  // ========================================================
  // SISTEMA DE CHAT LAN MESSENGER
  // ========================================================
  sendMessage({ senderId, senderName, senderRole, recipientId, text }) {
    if (!text || !text.trim()) return null;
    const msg = {
      id: 'msg_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      senderId,
      senderName,
      senderRole: senderRole || 'client',
      recipientId: recipientId || 'user_admin_top10',
      text: text.trim(),
      timestamp: new Date().toISOString(),
      read: false,
      _pendingSync: true
    };

    this.messages.push(msg);
    this.saveMessages();
    this.pushMessageToServer(msg);
    return msg;
  }

  getMessagesBetween(userId1, userId2) {
    if (!userId1 || !userId2) return [];
    return this.messages.filter(m =>
      (m.senderId === userId1 && m.recipientId === userId2) ||
      (m.senderId === userId2 && m.recipientId === userId1)
    ).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }

  markChatAsRead(recipientId, senderId) {
    let changed = false;
    this.messages.forEach(m => {
      if (m.recipientId === recipientId && m.senderId === senderId && !m.read) {
        m.read = true;
        changed = true;
      }
    });
    if (changed) {
      this.saveMessages();
      if (this.serverConfig.isEnabled()) {
        const baseUrl = this.serverConfig.getUrl();
        fetch(`${baseUrl}/messages.php?action=read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipientId, senderId })
        }).catch(() => {});
      }
    }
  }

  getUnreadMessagesCount(recipientId, senderId = null) {
    return this.messages.filter(m => {
      if (m.recipientId !== recipientId || m.read) return false;
      if (senderId && m.senderId !== senderId) return false;
      return true;
    }).length;
  }

  getConversationsForAdmin() {
    const staticData = getStaticSource();
    const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();
    const clients = this.users.filter(u => u && u.role !== 'admin' && (u.email || '').toLowerCase() !== adminEmail);
    const adminId = 'user_admin_top10';

    return clients.map(client => {
      const msgs = this.getMessagesBetween(adminId, client.id);
      const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      const unreadCount = msgs.filter(m => m.recipientId === adminId && !m.read).length;

      return {
        client,
        lastMessage: lastMsg ? lastMsg.text : 'Nenhuma mensagem recente.',
        timestamp: lastMsg ? lastMsg.timestamp : client.createdAt || new Date().toISOString(),
        unreadCount
      };
    }).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }
  // ========================================================
  // INTEGRAÇÃO FIREBASE - SINCRONIZAÇÃO ENTRE DISPOSITIVOS
  // ========================================================

  /**
   * Inicializa Firebase e faz merge dos dados da nuvem com localStorage.
   * Deve ser chamado pelo App após o primeiro render, para não bloquear o carregamento.
   */
  async initFirebase() {
    if (typeof window.FirebaseDB === 'undefined') return false;
    if (!window.FIREBASE_CONFIG || window.FIREBASE_CONFIG.enabled !== true) return false;

    const ok = window.FirebaseDB.init();
    if (!ok) return false;

    try {
      // 1. Carregar todos os dados do Firebase
      const { users: fbUsers, quotes: fbQuotes, messages: fbMessages } = await window.FirebaseDB.loadAll();

      const staticData = getStaticSource();
      const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();
      let changed = false;

      // 2. Merge de usuários (Firebase ganha em conflito, admin local nunca é sobrescrito)
      fbUsers.forEach(fbUser => {
        if (!fbUser || !fbUser.id) return;
        if (fbUser.email && fbUser.email.toLowerCase() === adminEmail) return;
        const idx = this.users.findIndex(lu =>
          lu.id === fbUser.id ||
          (lu.email && fbUser.email && lu.email.toLowerCase() === fbUser.email.toLowerCase())
        );
        if (idx >= 0) {
          // Preservar senha local se Firebase não tiver (senha nunca vai para Firebase)
          const localPwd = this.users[idx].password;
          this.users[idx] = Object.assign({}, this.users[idx], fbUser);
          if (!this.users[idx].password && localPwd) {
            this.users[idx].password = localPwd;
          }
        } else {
          this.users.push(fbUser);
          changed = true;
        }
      });
      this.ensureAdminUser();
      if (fbUsers.length > 0) {
        this.saveUsers();
        changed = true;
      }

      // 3. Merge de cotações (Firebase ganha em conflito)
      fbQuotes.forEach(fbQuote => {
        if (!fbQuote || !fbQuote.id) return;
        const idx = this.quotes.findIndex(lq => lq.id === fbQuote.id);
        if (idx >= 0) {
          this.quotes[idx] = Object.assign({}, this.quotes[idx], fbQuote);
        } else {
          this.quotes.unshift(fbQuote);
          changed = true;
        }
      });
      this.syncUsersFromQuotes();
      if (fbQuotes.length > 0) {
        this.saveQuotes();
        changed = true;
      }

      // 4. Merge de mensagens
      fbMessages.forEach(fbMsg => {
        if (!fbMsg || !fbMsg.id) return;
        const idx = this.messages.findIndex(lm => lm.id === fbMsg.id);
        if (idx >= 0) {
          this.messages[idx] = Object.assign({}, this.messages[idx], fbMsg);
        } else {
          this.messages.push(fbMsg);
          changed = true;
        }
      });
      if (fbMessages.length > 0) {
        this.saveMessages();
      }

      if (changed) this.notifyListeners();

      // 5. Publicar dados locais que ainda não estão no Firebase
      await this._uploadLocalDataToFirebase(adminEmail);

      // 6. Ativar listeners em tempo real
      window.FirebaseDB.listenForChanges((event) => {
        this._handleFirebaseChange(event);
      });

      console.info('[Store] ✅ Firebase integrado com sucesso.');
      return true;
    } catch (err) {
      console.error('[Store] Erro na integração Firebase:', err);
      return false;
    }
  }

  /**
   * Sobe dados locais para Firebase se ainda não existem lá.
   * @private
   */
  async _uploadLocalDataToFirebase(adminEmail) {
    if (!window.FirebaseDB || !window.FirebaseDB.isAvailable()) return;
    try {
      const [fbUsers, fbQuotes] = await Promise.all([
        window.FirebaseDB.getAllUsers(),
        window.FirebaseDB.getAllQuotes()
      ]);
      const fbUserIds = new Set(fbUsers.map(u => u.id));
      const fbQuoteIds = new Set(fbQuotes.map(q => q.id));

      const usersToUpload = this.users.filter(u =>
        u && u.id && !fbUserIds.has(u.id) &&
        u.role !== 'admin' &&
        !(u.email && u.email.toLowerCase() === adminEmail)
      );
      const quotesToUpload = this.quotes.filter(q => q && q.id && !fbQuoteIds.has(q.id));

      await Promise.all([
        ...usersToUpload.map(u => window.FirebaseDB.saveUser(u)),
        ...quotesToUpload.map(q => window.FirebaseDB.saveQuote(q))
      ]);

      if (usersToUpload.length + quotesToUpload.length > 0) {
        console.info(`[Store] 📤 Enviado para Firebase: ${usersToUpload.length} usuários, ${quotesToUpload.length} cotações`);
      }
    } catch (err) {
      console.warn('[Store] Erro ao subir dados locais para Firebase:', err);
    }
  }

  /**
   * Processa mudanças recebidas em tempo real do Firebase.
   * @private
   */
  _handleFirebaseChange(event) {
    if (!event || !event.type || !Array.isArray(event.data)) return;
    const staticData = getStaticSource();
    const adminEmail = (staticData.ADMIN_CREDENTIALS.email || '').toLowerCase();
    let changed = false;

    if (event.type === 'quotes') {
      event.data.forEach(fbQuote => {
        if (!fbQuote || !fbQuote.id) return;
        const idx = this.quotes.findIndex(q => q.id === fbQuote.id);
        if (idx >= 0) {
          const isNewer = !this.quotes[idx].updatedAt ||
            (fbQuote.updatedAt && new Date(fbQuote.updatedAt) > new Date(this.quotes[idx].updatedAt));
          if (isNewer) {
            this.quotes[idx] = Object.assign({}, this.quotes[idx], fbQuote);
            changed = true;
          }
        } else {
          this.quotes.unshift(fbQuote);
          changed = true;
        }
      });
      if (changed) {
        this.syncUsersFromQuotes();
        this.saveQuotes();
        this.notifyListeners();
      }
    } else if (event.type === 'users') {
      event.data.forEach(fbUser => {
        if (!fbUser || !fbUser.id) return;
        if (fbUser.email && fbUser.email.toLowerCase() === adminEmail) return;
        const idx = this.users.findIndex(u =>
          u.id === fbUser.id ||
          (u.email && fbUser.email && u.email.toLowerCase() === fbUser.email.toLowerCase())
        );
        if (idx >= 0) {
          const localPwd = this.users[idx].password;
          this.users[idx] = Object.assign({}, this.users[idx], fbUser);
          if (!this.users[idx].password && localPwd) this.users[idx].password = localPwd;
          changed = true;
        } else {
          this.users.push(fbUser);
          changed = true;
        }
      });
      if (changed) {
        this.ensureAdminUser();
        this.saveUsers();
        this.notifyListeners();
      }
    } else if (event.type === 'messages') {
      event.data.forEach(fbMsg => {
        if (!fbMsg || !fbMsg.id) return;
        const idx = this.messages.findIndex(m => m.id === fbMsg.id);
        if (idx < 0) {
          this.messages.push(fbMsg);
          changed = true;
        }
      });
      if (changed) {
        this.saveMessages();
        this.notifyListeners();
      }
    }
  }
}

// Instância global do Store
window.logixStore = new Store();
