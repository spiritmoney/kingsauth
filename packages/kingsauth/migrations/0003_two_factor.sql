-- KingsAuth 0003: two-step verification and step-up.

-- When the session last proved who it is (sign-in, or a fresh password,
-- code or passkey). Sensitive actions need this to be recent.
ALTER TABLE "session" ADD COLUMN "step_up_at" timestamptz;

-- One row per user who has set up an authenticator app. The TOTP secret is
-- encrypted with a key derived from the app secret (AES-256-GCM).
CREATE TABLE "two_factor" (
  "id"             text PRIMARY KEY,
  "user_id"        text NOT NULL UNIQUE REFERENCES "user" ("id") ON DELETE CASCADE,
  "totp_secret"    text NOT NULL,
  "totp_enabled"   boolean NOT NULL DEFAULT false,
  -- The last 30-second step a code was accepted for, so no code works twice.
  "totp_last_step" bigint NOT NULL DEFAULT 0,
  "created_at"     timestamptz NOT NULL DEFAULT now(),
  "updated_at"     timestamptz NOT NULL DEFAULT now()
);

-- Backup codes: only keyed hashes, each removed when used.
CREATE TABLE "backup_code" (
  "id"         text PRIMARY KEY,
  "user_id"    text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "code_hash"  text NOT NULL UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "backup_code_user_id_idx" ON "backup_code" ("user_id");
