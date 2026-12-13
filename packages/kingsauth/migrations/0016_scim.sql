-- KingsAuth 0016: SCIM provisioning.

-- One bearer token per use, for one organization. Only a keyed hash is
-- kept; the token is shown once.
CREATE TABLE "scim_token" (
  "id"           text PRIMARY KEY,
  "org_id"       text NOT NULL,
  "name"         text NOT NULL,
  "prefix"       text NOT NULL,
  "token_hash"   text NOT NULL UNIQUE,
  "created_by"   text NOT NULL,
  "created_at"   timestamptz NOT NULL,
  "last_used_at" timestamptz,
  "revoked_at"   timestamptz
);
CREATE INDEX "scim_token_org_id_idx" ON "scim_token" ("org_id");

-- What the identity provider calls a user or group (externalId), and
-- whether SCIM switched a user off, so it can switch them on again.
CREATE TABLE "scim_link" (
  "id"          text PRIMARY KEY,
  "org_id"      text NOT NULL,
  "kind"        text NOT NULL,
  "resource_id" text NOT NULL,
  "external_id" text NOT NULL,
  "active"      boolean NOT NULL,
  "created_at"  timestamptz NOT NULL,
  "updated_at"  timestamptz NOT NULL
);
ALTER TABLE "scim_link" ADD CONSTRAINT "scim_link_org_id_kind_resource_id_key" UNIQUE ("org_id", "kind", "resource_id");
CREATE INDEX "scim_link_external_idx" ON "scim_link" ("org_id", "kind", "external_id");
