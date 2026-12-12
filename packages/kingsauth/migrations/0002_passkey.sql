-- KingsAuth 0002: passkeys. One row per registered credential. The public
-- key is stored as the authenticator sent it (a COSE key, base64url); no
-- private key ever reaches the server.

CREATE TABLE "passkey" (
  "id"            text PRIMARY KEY,
  "user_id"       text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "credential_id" text NOT NULL UNIQUE,
  "public_key"    text NOT NULL,
  "algorithm"     integer NOT NULL,
  -- The authenticator's signature counter, up to 2^32 - 1.
  "counter"       bigint NOT NULL DEFAULT 0,
  "transports"    text,
  "name"          text NOT NULL DEFAULT '',
  "aaguid"        text,
  "backed_up"     boolean NOT NULL DEFAULT false,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "last_used_at"  timestamptz
);
CREATE INDEX "passkey_user_id_idx" ON "passkey" ("user_id");
