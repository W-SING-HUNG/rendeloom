ALTER TABLE polls ADD COLUMN reply_deadline TEXT;
--> statement-breakpoint
ALTER TABLE polls ADD COLUMN replies_paused INTEGER NOT NULL DEFAULT 0 CHECK(replies_paused IN (0,1));
--> statement-breakpoint
ALTER TABLE polls ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));
--> statement-breakpoint
ALTER TABLE polls ADD COLUMN lifecycle_revision INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE series ADD COLUMN reply_deadline TEXT;
--> statement-breakpoint
ALTER TABLE series ADD COLUMN replies_paused INTEGER NOT NULL DEFAULT 0 CHECK(replies_paused IN (0,1));
--> statement-breakpoint
ALTER TABLE series ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));
--> statement-breakpoint
ALTER TABLE series ADD COLUMN lifecycle_revision INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE INDEX polls_archive_workspace ON polls(workspace_id,archived,created_at DESC);
--> statement-breakpoint
CREATE INDEX series_archive_workspace ON series(workspace_id,archived,created_at DESC);
