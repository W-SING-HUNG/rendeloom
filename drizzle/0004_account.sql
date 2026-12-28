ALTER TABLE auth_sessions ADD COLUMN session_id TEXT;
--> statement-breakpoint
ALTER TABLE auth_sessions ADD COLUMN created_at INTEGER;
--> statement-breakpoint
ALTER TABLE auth_sessions ADD COLUMN last_seen_at INTEGER;
--> statement-breakpoint
UPDATE auth_sessions SET session_id=lower(hex(randomblob(16))),created_at=expires_at-1209600,last_seen_at=expires_at-1209600;
--> statement-breakpoint
CREATE UNIQUE INDEX auth_sessions_public_id ON auth_sessions(session_id);
