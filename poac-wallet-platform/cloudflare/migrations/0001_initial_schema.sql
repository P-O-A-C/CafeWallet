-- POAC Wallet D1 schema baseline.
-- Safe for adoption of the already-running database: IF NOT EXISTS / OR IGNORE only.
-- No existing rows are deleted or overwritten by this migration.

CREATE TABLE IF NOT EXISTS merchants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  logo_url TEXT,
  primary_color TEXT NOT NULL DEFAULT '#111827',
  text_color TEXT NOT NULL DEFAULT '#ffffff',
  accent_color TEXT NOT NULL DEFAULT '#f59e0b',
  reward_threshold INTEGER NOT NULL DEFAULT 10 CHECK (reward_threshold > 0),
  reward_description TEXT NOT NULL DEFAULT 'مكافأة',
  points_per_visit INTEGER NOT NULL DEFAULT 1 CHECK (points_per_visit >= 0),
  points_per_currency REAL NOT NULL DEFAULT 0 CHECK (points_per_currency >= 0),
  geofence_radius_m INTEGER NOT NULL DEFAULT 150,
  nearby_message TEXT,
  lat REAL,
  lng REAL,
  google_class_suffix TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  password_salt TEXT,
  role TEXT NOT NULL CHECK(role IN ('poac_admin','company_manager','employee')),
  merchant_id TEXT REFERENCES merchants(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT,
  CHECK ((role='poac_admin' AND merchant_id IS NULL) OR (role IN ('company_manager','employee') AND merchant_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  name TEXT,
  phone TEXT,
  birthday TEXT,
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  total_visits INTEGER NOT NULL DEFAULT 0 CHECK (total_visits >= 0),
  tier TEXT NOT NULL DEFAULT 'bronze',
  qr_token TEXT NOT NULL UNIQUE,
  last_visit_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (merchant_id, phone)
);

CREATE TABLE IF NOT EXISTS merchant_api_keys (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Staff key',
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS visits (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  points INTEGER NOT NULL CHECK (points >= 0),
  amount REAL,
  source TEXT NOT NULL DEFAULT 'staff',
  idempotency_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (merchant_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS redemptions (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  points INTEGER NOT NULL CHECK (points > 0),
  reward TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS wallet_events (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('earn','redeem','adjustment')),
  points_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS user_invites (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('poac_admin','company_manager','employee')),
  merchant_id TEXT REFERENCES merchants(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL DEFAULT 'admin',
  merchant_id TEXT REFERENCES merchants(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS wallet_provider_settings (
  provider TEXT PRIMARY KEY CHECK(provider IN ('google','apple')),
  status TEXT NOT NULL CHECK(status IN ('pending_approval','pending_certificate','approved','disabled')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_merchant ON admin_audit_logs(merchant_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customers_merchant_name ON customers(merchant_id,name);
CREATE INDEX IF NOT EXISTS idx_customers_merchant_visit ON customers(merchant_id,last_visit_at DESC);
CREATE INDEX IF NOT EXISTS idx_customers_qr_token ON customers(qr_token);
CREATE INDEX IF NOT EXISTS idx_invites_email ON user_invites(email,used_at,expires_at);
CREATE INDEX IF NOT EXISTS idx_keys_active ON merchant_api_keys(merchant_id,revoked_at);
CREATE INDEX IF NOT EXISTS idx_redemptions_merchant_created ON redemptions(merchant_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id,expires_at);
CREATE INDEX IF NOT EXISTS idx_users_merchant_role ON users(merchant_id,role,is_active);
CREATE INDEX IF NOT EXISTS idx_visits_customer_created ON visits(customer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_visits_merchant_created ON visits(merchant_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_event_reference
  ON wallet_events(event_type,reference_id) WHERE reference_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wallet_events_customer_created ON wallet_events(customer_id,created_at DESC);

INSERT OR IGNORE INTO wallet_provider_settings(provider,status,enabled)
VALUES ('google','pending_approval',1),('apple','pending_certificate',1);
