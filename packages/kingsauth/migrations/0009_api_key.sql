-- KingsAuth 0009: API keys.

-- A key for a person (org_id '') or for an organization. Only a keyed
-- hash of the key is stored; prefix is its first characters, shown in
-- lists so people can tell their keys apart. permissions is a JSON list.
-- user_id is the person a personal key acts for, and who made the key.
CREATE TABLE "api_key" (
  "id"           text PRIMARY KEY,
  "user_id"      text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "org_id"       text NOT NULL DEFAULT '',
  "name"         text NOT NULL,
  "prefix"       text NOT NULL,
  "key_hash"     text NOT NULL UNIQUE,
  "permissions"  text NOT NULL,
  "created_by"   text NOT NULL,
  "expires_at"   timestamptz,
  "last_used_at" timestamptz,
  "revoked_at"   timestamptz,
  "created_at"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "api_key_user_id_idx" ON "api_key" ("user_id");
CREATE INDEX "api_key_org_id_idx" ON "api_key" ("org_id");
