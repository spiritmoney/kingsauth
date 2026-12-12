-- KingsAuth 0011: smart accounts.

-- account is "eoa" (the split key's own address sends) or "safe" (the
-- split key owns a Safe smart account, which holds the funds and sends
-- through a bundler). account_address is the Safe's address; it is known
-- before the Safe is deployed. address stays the split key's own address.
ALTER TABLE "wallet" ADD COLUMN "account" text NOT NULL DEFAULT 'eoa';
ALTER TABLE "wallet" ADD COLUMN "account_address" text;

-- user_op_hash is the user operation's hash for sends from a smart
-- account; hash is the transaction that carried it, once known.
ALTER TABLE "wallet_tx" ADD COLUMN "user_op_hash" text;
