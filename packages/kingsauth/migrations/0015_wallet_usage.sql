-- KingsAuth 0015: wallet transactions waiting to be counted.

-- A project with a wallet service project key reports each wallet
-- transaction it sends. An event waits here, keyed by its wallet_tx id so a
-- repeated report counts once, until the service has taken it. Only the id,
-- the time and the kind (send, session, userop) are ever reported.
CREATE TABLE "wallet_usage" (
  "id"   text PRIMARY KEY,
  "kind" text NOT NULL,
  "at"   timestamptz NOT NULL
);
CREATE INDEX "wallet_usage_at_idx" ON "wallet_usage" ("at");
