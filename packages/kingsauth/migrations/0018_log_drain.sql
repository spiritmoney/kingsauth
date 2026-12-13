-- KingsAuth 0018: log drains.

-- Audit events waiting to be posted to the developer's log endpoint. An
-- event stays until the endpoint has answered with a 2xx.
CREATE TABLE "log_outbox" (
  "id"         text PRIMARY KEY,
  "payload"    text NOT NULL,
  "created_at" timestamptz NOT NULL
);
CREATE INDEX "log_outbox_created_at_idx" ON "log_outbox" ("created_at");

-- How delivery is going (one row, id 'state').
CREATE TABLE "log_drain" (
  "id"              text PRIMARY KEY,
  "attempts"        integer NOT NULL,
  "next_at"         timestamptz,
  "last_error"      text NOT NULL,
  "last_success_at" timestamptz,
  "updated_at"      timestamptz NOT NULL
);
