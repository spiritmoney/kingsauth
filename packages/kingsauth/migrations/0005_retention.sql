-- KingsAuth 0005: what retention needs to know.

-- When the person last signed in or used a session (refreshed at most once
-- a day). Accounts unused for long enough are warned, then deleted.
ALTER TABLE "user" ADD COLUMN "last_active_at" timestamptz;
UPDATE "user" u SET "last_active_at" = GREATEST(
  u."created_at",
  COALESCE((SELECT max(s."last_active_at") FROM "session" s WHERE s."user_id" = u."id"), u."created_at")
);
ALTER TABLE "user" ALTER COLUMN "last_active_at" SET NOT NULL;
ALTER TABLE "user" ALTER COLUMN "last_active_at" SET DEFAULT now();
CREATE INDEX "user_last_active_at_idx" ON "user" ("last_active_at");

-- When the person was warned that their unused account will be deleted.
-- Cleared when they come back.
ALTER TABLE "user" ADD COLUMN "inactivity_warned_at" timestamptz;
