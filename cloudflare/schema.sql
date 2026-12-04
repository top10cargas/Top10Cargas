-- TOP10 CARGAS - Schema SQL para Cloudflare D1 (SQLite)
-- Execute com:
--   npx wrangler d1 execute top10cargas-db --remote --file=./schema.sql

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
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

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
);

CREATE INDEX IF NOT EXISTS idx_quotes_client_id ON quotes(client_id);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status);
CREATE INDEX IF NOT EXISTS idx_quotes_created_at ON quotes(created_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL DEFAULT 'client',
  recipient_id TEXT NOT NULL,
  text TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, recipient_id);
CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON messages(timestamp);
