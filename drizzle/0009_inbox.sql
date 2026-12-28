CREATE TABLE inbox_items (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('poll','series','booking','workspace')),
 subject_id TEXT NOT NULL,
 scope_id TEXT NOT NULL DEFAULT '',
 action TEXT NOT NULL CHECK(action IN ('response','finalized','reopened','rules_changed','booked','cancelled','rescheduled','member_joined','role_changed','member_left')),
 bucket INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 read_at INTEGER,
 UNIQUE(user_id,kind,subject_id,scope_id,action,bucket)
);
--> statement-breakpoint
CREATE INDEX inbox_user_recent ON inbox_items(user_id,id DESC);
--> statement-breakpoint
CREATE INDEX inbox_user_created ON inbox_items(user_id,created_at);
--> statement-breakpoint
CREATE TRIGGER inbox_retention AFTER INSERT ON inbox_items BEGIN
 DELETE FROM inbox_items
 WHERE user_id=NEW.user_id
 AND (created_at<unixepoch()-7776000 OR id<COALESCE((SELECT id FROM inbox_items WHERE user_id=NEW.user_id ORDER BY id DESC LIMIT 1 OFFSET 999),0));
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_response_add AFTER INSERT ON ballots BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'poll',r.subject_id,r.scope_id,'response',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM polls p WHERE p.id=NEW.poll_id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM polls p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.poll_id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM polls p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.poll_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_response_change AFTER UPDATE ON ballots WHEN OLD.name IS NOT NEW.name OR OLD.choices IS NOT NEW.choices OR OLD.required IS NOT NEW.required BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'poll',r.subject_id,r.scope_id,'response',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM polls p WHERE p.id=NEW.poll_id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM polls p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.poll_id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM polls p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.poll_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_response_withdraw AFTER DELETE ON ballots BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'poll',r.subject_id,r.scope_id,'response',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM polls p WHERE p.id=OLD.poll_id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM polls p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=OLD.poll_id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM polls p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=OLD.poll_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_finalized AFTER UPDATE OF status ON polls WHEN OLD.status='open' AND NEW.status='final' BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'poll',r.subject_id,r.scope_id,'finalized',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM polls p WHERE p.id=NEW.id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM polls p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM polls p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_reopened AFTER UPDATE OF status ON polls WHEN OLD.status='final' AND NEW.status='open' BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'poll',r.subject_id,r.scope_id,'reopened',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM polls p WHERE p.id=NEW.id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM polls p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM polls p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_rules AFTER UPDATE OF reply_deadline,replies_paused ON polls WHEN OLD.reply_deadline IS NOT NEW.reply_deadline OR OLD.replies_paused IS NOT NEW.replies_paused BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'poll',r.subject_id,r.scope_id,'rules_changed',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM polls p WHERE p.id=NEW.id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM polls p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM polls p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_move AFTER UPDATE OF workspace_id ON polls WHEN OLD.workspace_id IS NOT NEW.workspace_id BEGIN
 DELETE FROM inbox_items WHERE kind='poll' AND subject_id=NEW.id AND scope_id<>COALESCE(NEW.workspace_id,'');
END;
--> statement-breakpoint
CREATE TRIGGER inbox_poll_delete AFTER DELETE ON polls BEGIN
 DELETE FROM inbox_items WHERE kind='poll' AND subject_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_response_add AFTER INSERT ON series_ballots BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'series',r.subject_id,r.scope_id,'response',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM series p WHERE p.id=NEW.series_id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM series p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.series_id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM series p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.series_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_response_change AFTER UPDATE ON series_ballots WHEN OLD.name IS NOT NEW.name OR OLD.choices IS NOT NEW.choices OR OLD.required IS NOT NEW.required BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'series',r.subject_id,r.scope_id,'response',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM series p WHERE p.id=NEW.series_id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM series p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.series_id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM series p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.series_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_response_withdraw AFTER DELETE ON series_ballots BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'series',r.subject_id,r.scope_id,'response',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM series p WHERE p.id=OLD.series_id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM series p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=OLD.series_id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM series p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=OLD.series_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_finalized AFTER UPDATE OF status ON series WHEN OLD.status='open' AND NEW.status='final' BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'series',r.subject_id,r.scope_id,'finalized',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM series p WHERE p.id=NEW.id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM series p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM series p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_reopened AFTER UPDATE OF status ON series WHEN OLD.status='final' AND NEW.status='open' BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'series',r.subject_id,r.scope_id,'reopened',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM series p WHERE p.id=NEW.id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM series p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM series p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_rules AFTER UPDATE OF reply_deadline,replies_paused ON series WHEN OLD.reply_deadline IS NOT NEW.reply_deadline OR OLD.replies_paused IS NOT NEW.replies_paused BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'series',r.subject_id,r.scope_id,'rules_changed',unixepoch()/60,unixepoch()
 FROM (SELECT p.owner_id AS user_id,p.id AS subject_id,'' AS scope_id FROM series p WHERE p.id=NEW.id AND p.workspace_id IS NULL
 UNION ALL SELECT w.owner_id,p.id,p.workspace_id FROM series p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=NEW.id
 UNION ALL SELECT m.user_id,p.id,p.workspace_id FROM series p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.role='editor' WHERE p.id=NEW.id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_move AFTER UPDATE OF workspace_id ON series WHEN OLD.workspace_id IS NOT NEW.workspace_id BEGIN
 DELETE FROM inbox_items WHERE kind='series' AND subject_id=NEW.id AND scope_id<>COALESCE(NEW.workspace_id,'');
END;
--> statement-breakpoint
CREATE TRIGGER inbox_series_delete AFTER DELETE ON series BEGIN
 DELETE FROM inbox_items WHERE kind='series' AND subject_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_booking_added AFTER INSERT ON bookings BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'booking',r.subject_id,r.scope_id,'booked',unixepoch()/60,unixepoch()
 FROM (SELECT NEW.owner_id AS user_id,NEW.id AS subject_id,'' AS scope_id WHERE EXISTS (SELECT 1 FROM users WHERE id=NEW.owner_id)) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_booking_cancelled AFTER UPDATE OF status ON bookings WHEN OLD.status='confirmed' AND NEW.status='cancelled' BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'booking',r.subject_id,r.scope_id,'cancelled',unixepoch()/60,unixepoch()
 FROM (SELECT NEW.owner_id AS user_id,NEW.id AS subject_id,'' AS scope_id WHERE EXISTS (SELECT 1 FROM users WHERE id=NEW.owner_id)) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_booking_rescheduled AFTER UPDATE OF start_ms,end_ms ON bookings WHEN NEW.status='confirmed' AND (OLD.start_ms IS NOT NEW.start_ms OR OLD.end_ms IS NOT NEW.end_ms) BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'booking',r.subject_id,r.scope_id,'rescheduled',unixepoch()/60,unixepoch()
 FROM (SELECT NEW.owner_id AS user_id,NEW.id AS subject_id,'' AS scope_id WHERE EXISTS (SELECT 1 FROM users WHERE id=NEW.owner_id)) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_booking_deleted AFTER DELETE ON bookings BEGIN
 DELETE FROM inbox_items WHERE kind='booking' AND subject_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_workspace_member_joined AFTER INSERT ON workspace_members BEGIN
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'workspace',r.subject_id,r.scope_id,'member_joined',unixepoch()/60,unixepoch()
 FROM (SELECT w.owner_id AS user_id,w.id AS subject_id,w.id AS scope_id FROM workspaces w WHERE w.id=NEW.workspace_id UNION ALL SELECT NEW.user_id,w.id,w.id FROM workspaces w JOIN users u ON u.id=NEW.user_id WHERE w.id=NEW.workspace_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_workspace_role_changed AFTER UPDATE OF role ON workspace_members WHEN OLD.role IS NOT NEW.role BEGIN
 DELETE FROM inbox_items WHERE user_id=OLD.user_id AND kind IN ('poll','series') AND scope_id=OLD.workspace_id AND NEW.role!='editor';
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'workspace',r.subject_id,r.scope_id,'role_changed',unixepoch()/60,unixepoch()
 FROM (SELECT w.owner_id AS user_id,w.id AS subject_id,w.id AS scope_id FROM workspaces w WHERE w.id=NEW.workspace_id UNION ALL SELECT NEW.user_id,w.id,w.id FROM workspaces w JOIN users u ON u.id=NEW.user_id WHERE w.id=NEW.workspace_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_workspace_member_left AFTER DELETE ON workspace_members BEGIN
 DELETE FROM inbox_items WHERE user_id=OLD.user_id AND scope_id=OLD.workspace_id;
 INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at)
 SELECT r.user_id,'workspace',r.subject_id,r.scope_id,'member_left',unixepoch()/60,unixepoch()
 FROM (SELECT w.owner_id AS user_id,w.id AS subject_id,w.id AS scope_id FROM workspaces w WHERE w.id=OLD.workspace_id) r WHERE r.user_id IS NOT NULL
 ON CONFLICT(user_id,kind,subject_id,scope_id,action,bucket) DO UPDATE SET
 created_at=excluded.created_at,read_at=NULL;
END;
--> statement-breakpoint
CREATE TRIGGER inbox_workspace_deleted AFTER DELETE ON workspaces BEGIN
 DELETE FROM inbox_items WHERE scope_id=OLD.id;
END;
