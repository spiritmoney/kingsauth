-- KingsAuth 0017: KingsAuth as the sign-in provider (OpenID Connect).

-- Access tokens given to the developer's own apps. Only a keyed hash.
CREATE TABLE "oidc_token" (
  "id"         text PRIMARY KEY,
  "token_hash" text NOT NULL UNIQUE,
  "user_id"    text NOT NULL,
  "client_id"  text NOT NULL,
  "scope"      text NOT NULL,
  "created_at" timestamptz NOT NULL,
  "expires_at" timestamptz NOT NULL
);
CREATE INDEX "oidc_token_user_id_idx" ON "oidc_token" ("user_id");
CREATE INDEX "oidc_token_expires_at_idx" ON "oidc_token" ("expires_at");

-- What each person has allowed each app to see.
CREATE TABLE "oidc_consent" (
  "id"         text PRIMARY KEY,
  "user_id"    text NOT NULL,
  "client_id"  text NOT NULL,
  "scope"      text NOT NULL,
  "created_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL
);
ALTER TABLE "oidc_consent" ADD CONSTRAINT "oidc_consent_user_id_client_id_key" UNIQUE ("user_id", "client_id");
