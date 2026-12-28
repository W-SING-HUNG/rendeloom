CREATE TABLE workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX workspaces_owner ON workspaces(owner_id,created_at);
--> statement-breakpoint
CREATE TABLE workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,user_id)
);
--> statement-breakpoint
CREATE INDEX workspace_members_user ON workspace_members(user_id,workspace_id);
--> statement-breakpoint
CREATE TABLE workspace_invites (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  claim_nonce TEXT
);
--> statement-breakpoint
CREATE INDEX workspace_invites_active ON workspace_invites(workspace_id,expires_at);
--> statement-breakpoint
ALTER TABLE polls ADD COLUMN workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX polls_workspace_created ON polls(workspace_id,created_at DESC,id);
