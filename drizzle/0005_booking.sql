CREATE TABLE availability_profiles (
 owner_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 timezone TEXT NOT NULL,
 weekly TEXT NOT NULL CHECK(json_valid(weekly) AND json_array_length(weekly)=7),
 exceptions TEXT NOT NULL CHECK(json_valid(exceptions)),
 version INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE appointment_types (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 description TEXT NOT NULL DEFAULT '',
 location TEXT NOT NULL DEFAULT '',
 duration INTEGER NOT NULL CHECK(duration BETWEEN 5 AND 480),
 step INTEGER NOT NULL CHECK(step BETWEEN 5 AND 120),
 buffer_before INTEGER NOT NULL CHECK(buffer_before BETWEEN 0 AND 180),
 buffer_after INTEGER NOT NULL CHECK(buffer_after BETWEEN 0 AND 180),
 min_notice INTEGER NOT NULL CHECK(min_notice BETWEEN 0 AND 10080),
 horizon_days INTEGER NOT NULL CHECK(horizon_days BETWEEN 1 AND 180),
 daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 0 AND 100),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
 version INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX appointment_types_owner ON appointment_types(owner_id,archived,created_at DESC);
--> statement-breakpoint
CREATE TABLE bookings (
 id TEXT PRIMARY KEY NOT NULL,
 type_id TEXT NOT NULL REFERENCES appointment_types(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 key_hash TEXT NOT NULL,
 title TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 location TEXT NOT NULL DEFAULT '',
 timezone TEXT NOT NULL,
 start_ms INTEGER NOT NULL,
 end_ms INTEGER NOT NULL,
 busy_start INTEGER NOT NULL,
 busy_end INTEGER NOT NULL,
 guest_name TEXT NOT NULL CHECK(length(guest_name) BETWEEN 1 AND 60),
 guest_contact TEXT NOT NULL CHECK(length(guest_contact) BETWEEN 1 AND 128),
 guest_note TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled')),
 sequence INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL,
 cancelled_at TEXT,
 CHECK(busy_start<=start_ms AND start_ms<end_ms AND end_ms<=busy_end),
 CHECK((status='confirmed' AND cancelled_at IS NULL) OR (status='cancelled' AND cancelled_at IS NOT NULL)),
 UNIQUE(type_id,key_hash)
);
--> statement-breakpoint
CREATE INDEX bookings_owner_busy ON bookings(owner_id,status,busy_start,busy_end);
--> statement-breakpoint
CREATE INDEX bookings_type_day ON bookings(type_id,status,start_ms);
--> statement-breakpoint
CREATE INDEX bookings_owner_start ON bookings(owner_id,start_ms,id);
