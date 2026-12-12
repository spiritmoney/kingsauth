-- KingsAuth 0006: testnet wallets.

-- One wallet per person, per chain, in this app. app_share is the app's
-- piece of the key, sealed with KINGSAUTH_WALLET_KEY. backup_blob holds the
-- backup piece only when it is sealed with a passkey; KingsAuth cannot open
-- it. A file backup is kept by the person and nothing is stored here.
CREATE TABLE "wallet" (
  "id"          text PRIMARY KEY,
  "user_id"     text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "chain"       text NOT NULL,
  "address"     text NOT NULL,
  "app_share"   text NOT NULL,
  "backup_kind" text NOT NULL,
  "backup_blob" text,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("user_id", "chain"),
  UNIQUE ("chain", "address")
);

-- Every send, from the moment signing starts. The daily limit counts all
-- that did not fail. value_wei is the amount in the chain's smallest unit.
CREATE TABLE "wallet_tx" (
  "id"         text PRIMARY KEY,
  "wallet_id"  text NOT NULL REFERENCES "wallet" ("id") ON DELETE CASCADE,
  "user_id"    text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "chain"      text NOT NULL,
  "to_address" text NOT NULL,
  "value_wei"  text NOT NULL,
  "nonce"      bigint NOT NULL,
  "status"     text NOT NULL,
  "hash"       text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "wallet_tx_wallet_created_idx" ON "wallet_tx" ("wallet_id", "created_at");
CREATE INDEX "wallet_tx_user_id_idx" ON "wallet_tx" ("user_id");
