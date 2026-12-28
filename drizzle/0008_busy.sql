CREATE TABLE busy_blocks (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 timezone TEXT NOT NULL,
 start_ms INTEGER NOT NULL,
 end_ms INTEGER NOT NULL,
 repeat_weeks INTEGER NOT NULL CHECK(repeat_weeks BETWEEN 1 AND 12),
 repeat_count INTEGER NOT NULL CHECK(repeat_count BETWEEN 1 AND 53),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 write_token TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 CHECK(start_ms<end_ms),
 UNIQUE(id,owner_id)
);
--> statement-breakpoint
CREATE INDEX busy_blocks_owner ON busy_blocks(owner_id,start_ms,id);
--> statement-breakpoint
CREATE TABLE busy_intervals (
 block_id TEXT NOT NULL,
 owner_id TEXT NOT NULL,
 ordinal INTEGER NOT NULL CHECK(ordinal>=0),
 start_ms INTEGER NOT NULL,
 end_ms INTEGER NOT NULL,
 CHECK(start_ms<end_ms),
 PRIMARY KEY(block_id,ordinal),
 FOREIGN KEY(block_id,owner_id) REFERENCES busy_blocks(id,owner_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX busy_intervals_owner ON busy_intervals(owner_id,start_ms,end_ms);
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN updated_at TEXT;
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN initial_start_ms INTEGER;
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN anonymized_at TEXT;
--> statement-breakpoint
UPDATE bookings SET updated_at=COALESCE(cancelled_at,created_at),initial_start_ms=start_ms;
