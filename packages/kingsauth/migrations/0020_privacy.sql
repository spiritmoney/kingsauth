-- KingsAuth 0020: privacy toolkit.

-- A person's request to have their account and user data deleted. The id is
-- the user's id, so there is at most one. Maintenance deletes the account
-- when delete_at has passed.
CREATE TABLE "deletion_request" (
  "id"         text PRIMARY KEY,
  "created_at" timestamptz NOT NULL,
  "delete_at"  timestamptz NOT NULL
);
CREATE INDEX "deletion_request_delete_at_idx" ON "deletion_request" ("delete_at");

-- What each person agreed to, or withdrew from. Rows are only ever added,
-- so the history shows who agreed to what, when and to which wording.
CREATE TABLE "consent" (
  "id"         text PRIMARY KEY,
  "user_id"    text NOT NULL,
  "purpose"    text NOT NULL,
  "granted"    boolean NOT NULL,
  "version"    text NOT NULL,
  "created_at" timestamptz NOT NULL
);
CREATE INDEX "consent_user_id_idx" ON "consent" ("user_id", "created_at");
