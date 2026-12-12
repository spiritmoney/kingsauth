-- KingsAuth 0010: token transfers and contract calls from wallets.

-- kind is "native", "token" or "call". For a token, asset is the token's
-- address (lower case) and value_wei holds the amount in the token's
-- smallest unit; to_address is the recipient. For a call, to_address is
-- the contract and method the function signature.
ALTER TABLE "wallet_tx" ADD COLUMN "kind" text NOT NULL DEFAULT 'native';
ALTER TABLE "wallet_tx" ADD COLUMN "asset" text;
ALTER TABLE "wallet_tx" ADD COLUMN "method" text;
