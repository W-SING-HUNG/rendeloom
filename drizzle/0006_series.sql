CREATE TABLE series (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 description TEXT NOT NULL DEFAULT '',
 location TEXT NOT NULL DEFAULT '',
 timezone TEXT NOT NULL,
 duration INTEGER NOT NULL CHECK(duration BETWEEN 5 AND 1440),
 session_count INTEGER NOT NULL CHECK(session_count BETWEEN 2 AND 5),
 slots TEXT NOT NULL CHECK(json_valid(slots) AND json_array_length(slots) BETWEEN 3 AND 18),
 created_at TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 generation INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','final')),
 final_slots TEXT,
 finalized_at TEXT,
 CHECK((status='open' AND final_slots IS NULL) OR (status='final' AND json_valid(final_slots) AND json_array_length(final_slots)=session_count))
);
--> statement-breakpoint
CREATE INDEX series_owner ON series(owner_id,created_at DESC);
--> statement-breakpoint
CREATE INDEX series_workspace ON series(workspace_id,created_at DESC);
--> statement-breakpoint
CREATE TABLE series_ballots (
 id TEXT PRIMARY KEY NOT NULL,
 series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
 editor_key TEXT NOT NULL,
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
 choices TEXT NOT NULL CHECK(json_valid(choices)),
 required INTEGER NOT NULL DEFAULT 0 CHECK(required IN(0,1)),
 UNIQUE(series_id,editor_key)
);
--> statement-breakpoint
CREATE TRIGGER series_ballot_added AFTER INSERT ON series_ballots BEGIN
 UPDATE series SET revision=revision+1 WHERE id=NEW.series_id;
END;
--> statement-breakpoint
CREATE TRIGGER series_ballot_changed AFTER UPDATE ON series_ballots BEGIN
 UPDATE series SET revision=revision+1 WHERE id=NEW.series_id;
END;
--> statement-breakpoint
CREATE TRIGGER series_ballot_removed AFTER DELETE ON series_ballots BEGIN
 UPDATE series SET revision=revision+1 WHERE id=OLD.series_id;
END;
