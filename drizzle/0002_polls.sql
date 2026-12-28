CREATE TABLE polls (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL,
  duration INTEGER NOT NULL CHECK (duration BETWEEN 5 AND 1440),
  slots TEXT NOT NULL CHECK (json_valid(slots) AND json_array_length(slots) BETWEEN 2 AND 32),
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','final')),
  final_slot_id TEXT,
  sequence INTEGER NOT NULL DEFAULT 0,
  finalized_at TEXT,
  CHECK ((status='open' AND final_slot_id IS NULL) OR (status='final' AND final_slot_id IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX polls_owner_created ON polls(owner_id,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE ballots (
  id TEXT PRIMARY KEY NOT NULL,
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  editor_key TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  choices TEXT NOT NULL CHECK(json_valid(choices)),
  required INTEGER NOT NULL DEFAULT 0 CHECK(required IN (0,1)),
  UNIQUE(poll_id, editor_key)
);
