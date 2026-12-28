CREATE TABLE calendar_subscriptions (
 owner_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 revision TEXT NOT NULL,
 mode TEXT NOT NULL DEFAULT 'busy' CHECK(mode IN ('busy','details')),
 horizon_days INTEGER NOT NULL DEFAULT 90 CHECK(horizon_days IN (30,90,180)),
 locale TEXT NOT NULL DEFAULT 'zh-CN' CHECK(locale IN ('zh-CN','en')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX bookings_calendar_end ON bookings(owner_id,status,end_ms,start_ms);
--> statement-breakpoint
CREATE INDEX busy_intervals_calendar_end ON busy_intervals(owner_id,end_ms,start_ms);
