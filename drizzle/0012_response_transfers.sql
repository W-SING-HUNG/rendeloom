CREATE TABLE poll_response_transfers (
 ballot_id TEXT PRIMARY KEY NOT NULL REFERENCES ballots(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
 source_key TEXT NOT NULL CHECK(length(source_key)=64 AND source_key NOT GLOB '*[^0-9a-f]*'),
 expires_at INTEGER NOT NULL CHECK(typeof(expires_at)='integer' AND expires_at>0),
 target_key TEXT CHECK(target_key IS NULL OR (length(target_key)=64 AND target_key NOT GLOB '*[^0-9a-f]*')),
 consumed_at INTEGER CHECK(consumed_at IS NULL OR (typeof(consumed_at)='integer' AND consumed_at>0)),
 CHECK((target_key IS NULL AND consumed_at IS NULL) OR
       (target_key IS NOT NULL AND consumed_at IS NOT NULL AND target_key<>source_key AND consumed_at<expires_at))
);
--> statement-breakpoint
CREATE INDEX poll_response_transfers_expiry ON poll_response_transfers(expires_at);
--> statement-breakpoint
CREATE TRIGGER poll_response_transfers_consume AFTER UPDATE OF consumed_at ON poll_response_transfers
 WHEN OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL BEGIN
 UPDATE ballots SET editor_key=NEW.target_key
 WHERE id=NEW.ballot_id AND editor_key=NEW.source_key
   AND NOT EXISTS(SELECT 1 FROM ballots x
     WHERE x.poll_id=(SELECT poll_id FROM ballots WHERE id=NEW.ballot_id)
       AND x.editor_key=NEW.target_key AND x.id<>NEW.ballot_id);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'response transfer conflict') END;
END;
--> statement-breakpoint
CREATE TABLE series_response_transfers (
 ballot_id TEXT PRIMARY KEY NOT NULL REFERENCES series_ballots(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
 source_key TEXT NOT NULL CHECK(length(source_key)=64 AND source_key NOT GLOB '*[^0-9a-f]*'),
 expires_at INTEGER NOT NULL CHECK(typeof(expires_at)='integer' AND expires_at>0),
 target_key TEXT CHECK(target_key IS NULL OR (length(target_key)=64 AND target_key NOT GLOB '*[^0-9a-f]*')),
 consumed_at INTEGER CHECK(consumed_at IS NULL OR (typeof(consumed_at)='integer' AND consumed_at>0)),
 CHECK((target_key IS NULL AND consumed_at IS NULL) OR
       (target_key IS NOT NULL AND consumed_at IS NOT NULL AND target_key<>source_key AND consumed_at<expires_at))
);
--> statement-breakpoint
CREATE INDEX series_response_transfers_expiry ON series_response_transfers(expires_at);
--> statement-breakpoint
CREATE TRIGGER series_response_transfers_consume AFTER UPDATE OF consumed_at ON series_response_transfers
 WHEN OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL BEGIN
 UPDATE series_ballots SET editor_key=NEW.target_key
 WHERE id=NEW.ballot_id AND editor_key=NEW.source_key
   AND NOT EXISTS(SELECT 1 FROM series_ballots x
     WHERE x.series_id=(SELECT series_id FROM series_ballots WHERE id=NEW.ballot_id)
       AND x.editor_key=NEW.target_key AND x.id<>NEW.ballot_id);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'response transfer conflict') END;
END;
