-- KingsAuth 0014: the Pro entitlement.

-- The latest signed entitlement the hosted wallet service gave this app
-- (one row, id 'current'), kept here so every server process and
-- serverless function sees it. It is checked against the pinned key
-- every time it is read; nothing here can switch a feature on by itself.
CREATE TABLE "wallet_entitlement" (
  "id"         text PRIMARY KEY,
  "token"      text NOT NULL,
  "fetched_at" timestamptz NOT NULL
);
