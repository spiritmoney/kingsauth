-- KingsAuth 0013: taking ended session keys off the account.

-- A session key that expires or is revoked loses its sealed key, but its
-- delegate and allowance stay on the person's Safe until an operation the
-- person's device signs removes them. removal says where that stands:
-- none (nothing to remove), queued, sent (in an operation with the
-- bundler; removal_tx is that wallet_tx) or done.
ALTER TABLE "wallet_session" ADD COLUMN "removal" text NOT NULL DEFAULT 'none';
ALTER TABLE "wallet_session" ADD COLUMN "removal_tx" text;
-- Sessions that ended before this column existed are queued, so the
-- device takes them off at its next operation.
UPDATE "wallet_session" SET "removal" = 'queued' WHERE "status" IN ('expired', 'revoked');
