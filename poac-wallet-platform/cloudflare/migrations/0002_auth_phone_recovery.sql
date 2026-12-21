-- Phone verification and SMS recovery for POAC Wallet user accounts.
-- Safe additive migration; existing users remain intact and must verify a phone after next login.
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN phone_verified_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_unique
  ON users(phone) WHERE phone IS NOT NULL;

CREATE TABLE IF NOT EXISTS auth_sms_events (
  id TEXT PRIMARY KEY,
  phone_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('send','check')),
  purpose TEXT NOT NULL CHECK(purpose IN ('bootstrap','activation','password_reset','account_phone')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_sms_phone_time
  ON auth_sms_events(phone_hash,event_type,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_sms_ip_time
  ON auth_sms_events(ip_hash,event_type,created_at DESC);
