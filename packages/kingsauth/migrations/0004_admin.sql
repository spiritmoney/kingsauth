-- KingsAuth 0004: roles, bans and admin-assisted account resets.

-- role is yours to set (for example "admin"); KingsAuth only reads it.
ALTER TABLE "user" ADD COLUMN "role" text;
ALTER TABLE "user" ADD COLUMN "banned_at" timestamptz;
ALTER TABLE "user" ADD COLUMN "ban_reason" text;
-- Empty for a ban with no end.
ALTER TABLE "user" ADD COLUMN "ban_expires_at" timestamptz;
CREATE INDEX "user_created_at_idx" ON "user" ("created_at");

-- Reading the whole audit log, newest first, and trimming old events.
CREATE INDEX "audit_event_created_at_idx" ON "audit_event" ("created_at");

-- An admin started a reset of this account. It happens at execute_at
-- unless the person cancels it with the emailed link (token_hash holds
-- only a keyed hash of it) or while signed in.
CREATE TABLE "account_reset" (
  "id"           text PRIMARY KEY,
  "user_id"      text NOT NULL UNIQUE REFERENCES "user" ("id") ON DELETE CASCADE,
  "requested_by" text NOT NULL,
  "reason"       text NOT NULL DEFAULT '',
  "token_hash"   text NOT NULL UNIQUE,
  "execute_at"   timestamptz NOT NULL,
  "created_at"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "account_reset_execute_at_idx" ON "account_reset" ("execute_at");
