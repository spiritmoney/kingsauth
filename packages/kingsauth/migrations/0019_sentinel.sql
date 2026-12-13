-- KingsAuth 0019: Sentinel.

-- Failed sign-ins by address (both hashed), kept for the detection window.
CREATE TABLE "sentinel_hit" (
  "id"         text PRIMARY KEY,
  "key"        text NOT NULL,
  "subject"    text NOT NULL,
  "at"         timestamptz NOT NULL,
  "expires_at" timestamptz NOT NULL
);
CREATE INDEX "sentinel_hit_key_idx" ON "sentinel_hit" ("key", "at");
CREATE INDEX "sentinel_hit_expires_at_idx" ON "sentinel_hit" ("expires_at");

-- Addresses flagged for credential stuffing (id is the hashed address).
CREATE TABLE "sentinel_block" (
  "id"         text PRIMARY KEY,
  "action"     text NOT NULL,
  "created_at" timestamptz NOT NULL,
  "expires_at" timestamptz NOT NULL
);
CREATE INDEX "sentinel_block_expires_at_idx" ON "sentinel_block" ("expires_at");

-- Where and with what each session started ("s:<session id>"), and where
-- each person last signed in ("u:<user id>"). geo is "lat,lon" or empty.
CREATE TABLE "sentinel_state" (
  "id"         text PRIMARY KEY,
  "ua"         text NOT NULL,
  "geo"        text,
  "flagged"    boolean NOT NULL,
  "reasons"    text NOT NULL,
  "at"         timestamptz NOT NULL,
  "expires_at" timestamptz NOT NULL
);
CREATE INDEX "sentinel_state_expires_at_idx" ON "sentinel_state" ("expires_at");
