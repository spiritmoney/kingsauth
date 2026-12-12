-- KingsAuth 0012: session keys for smart accounts (Pro).

-- A session key is a delegate of a person's Safe with an on-chain
-- allowance (Safe's AllowanceModule). The key is made on the server and
-- kept only sealed with KINGSAUTH_WALLET_KEY in sealed_key; it is set to
-- null when the session expires or is revoked, so nobody can sign with it
-- again. asset is '' for the native coin or the token's address (lower
-- case); limit_amount is in its smallest unit. status is pending (being
-- set up), active, expired or revoked.
CREATE TABLE "wallet_session" (
  "id"            text PRIMARY KEY,
  "wallet_id"     text NOT NULL REFERENCES "wallet" ("id") ON DELETE CASCADE,
  "user_id"       text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "chain"         text NOT NULL,
  "delegate"      text NOT NULL,
  "asset"         text NOT NULL DEFAULT '',
  "limit_amount"  text NOT NULL,
  "reset_minutes" integer NOT NULL DEFAULT 0,
  "sealed_key"    text,
  "status"        text NOT NULL,
  "expires_at"    timestamptz NOT NULL,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "wallet_session_user_chain_idx" ON "wallet_session" ("user_id", "chain");
CREATE INDEX "wallet_session_expires_at_idx" ON "wallet_session" ("expires_at");
