ALTER TABLE polls ADD COLUMN candidate_revision INTEGER NOT NULL DEFAULT 1 CHECK(candidate_revision>=1);
--> statement-breakpoint
ALTER TABLE polls ADD COLUMN withdrawn_slots TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(withdrawn_slots) AND json_type(withdrawn_slots)='array' AND json_array_length(withdrawn_slots)<=256);
--> statement-breakpoint
ALTER TABLE series ADD COLUMN candidate_revision INTEGER NOT NULL DEFAULT 1 CHECK(candidate_revision>=1);
--> statement-breakpoint
ALTER TABLE series ADD COLUMN withdrawn_slots TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(withdrawn_slots) AND json_type(withdrawn_slots)='array' AND json_array_length(withdrawn_slots)<=256);
