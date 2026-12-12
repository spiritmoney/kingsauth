-- KingsAuth 0007: wallet steps kept in the database.

-- A wallet step (creating, sending or recovering) in progress, so any
-- server process or serverless call can continue it. state is sealed with
-- KINGSAUTH_WALLET_KEY: it holds the step's secret seed and the messages
-- so far. version moves on with every answer, so a step is answered once.
-- At most one step per person and chain. Rows last 3 minutes.
CREATE TABLE "wallet_run" (
  "id"         text PRIMARY KEY,
  "user_id"    text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "session_id" text NOT NULL,
  "chain"      text NOT NULL,
  "kind"       text NOT NULL,
  "version"    integer NOT NULL,
  "state"      text NOT NULL,
  "tx_id"      text,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("user_id", "chain")
);
CREATE INDEX "wallet_run_expires_at_idx" ON "wallet_run" ("expires_at");
