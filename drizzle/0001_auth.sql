CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_rounds INTEGER NOT NULL CHECK(password_rounds>0),
  recovery_hash TEXT NOT NULL,
  auth_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS auth_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS auth_limits_expiry ON auth_limits(expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS auth_settings (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
