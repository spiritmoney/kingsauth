-- KingsAuth 0001: users, accounts, sessions, verification codes, audit
-- events and rate limits. Applied by `npx kingsauth migrate`, which records
-- each file in kingsauth_migrations with its checksum. Never edit a file
-- that has shipped: add a new numbered file instead.

CREATE TABLE "user" (
  "id"             text PRIMARY KEY,
  "email"          text NOT NULL UNIQUE,
  "name"           text NOT NULL DEFAULT '',
  "email_verified" boolean NOT NULL DEFAULT false,
  "image"          text,
  "created_at"     timestamptz NOT NULL DEFAULT now(),
  "updated_at"     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE "account" (
  "id"                  text PRIMARY KEY,
  "user_id"             text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "provider_id"         text NOT NULL,
  "provider_account_id" text NOT NULL,
  "password_hash"       text,
  "created_at"          timestamptz NOT NULL DEFAULT now(),
  "updated_at"          timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("provider_id", "provider_account_id")
);
CREATE INDEX "account_user_id_idx" ON "account" ("user_id");

CREATE TABLE "session" (
  "id"             text PRIMARY KEY,
  "user_id"        text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "token_hash"     text NOT NULL UNIQUE,
  "user_agent"     text,
  "ip_address"     text,
  "created_at"     timestamptz NOT NULL DEFAULT now(),
  "last_active_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at"     timestamptz NOT NULL
);
CREATE INDEX "session_user_id_idx" ON "session" ("user_id");
CREATE INDEX "session_expires_at_idx" ON "session" ("expires_at");

-- Codes and links. "value" holds only a keyed hash, never the code itself.
CREATE TABLE "verification" (
  "id"         text PRIMARY KEY,
  "identifier" text NOT NULL,
  "value"      text NOT NULL UNIQUE,
  "data"       jsonb,
  "attempts"   integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL
);
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");
CREATE INDEX "verification_expires_at_idx" ON "verification" ("expires_at");

-- Kept when a user is deleted, so the history survives.
CREATE TABLE "audit_event" (
  "id"         text PRIMARY KEY,
  "user_id"    text,
  "type"       text NOT NULL,
  "ip_address" text,
  "metadata"   jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "audit_event_user_id_idx" ON "audit_event" ("user_id", "created_at");

-- One row per counter and time window. "id" is a keyed hash, so IP
-- addresses and emails are not stored here in the clear.
CREATE TABLE "rate_limit" (
  "id"         text PRIMARY KEY,
  "count"      integer NOT NULL DEFAULT 0,
  "expires_at" timestamptz NOT NULL
);
CREATE INDEX "rate_limit_expires_at_idx" ON "rate_limit" ("expires_at");
