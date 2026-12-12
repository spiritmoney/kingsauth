-- KingsAuth 0008: organizations, nested units, memberships, invitations.

CREATE TABLE "organization" (
  "id"         text PRIMARY KEY,
  "name"       text NOT NULL,
  "slug"       text UNIQUE,
  "created_by" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- Units nest through parent_id (NULL at the top). The engine keeps the
-- tree free of loops and within organizations.maxDepth.
CREATE TABLE "org_unit" (
  "id"         text PRIMARY KEY,
  "org_id"     text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "parent_id"  text,
  "name"       text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "org_unit_org_id_idx" ON "org_unit" ("org_id");

-- A role held by a person for the whole organization (unit_id '') or for
-- one unit and everything below it.
CREATE TABLE "org_member" (
  "id"         text PRIMARY KEY,
  "org_id"     text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "user_id"    text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "unit_id"    text NOT NULL DEFAULT '',
  "role"       text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("org_id", "user_id", "unit_id")
);
CREATE INDEX "org_member_user_id_idx" ON "org_member" ("user_id");

-- An emailed invitation. Only a keyed hash of the link's token is stored.
-- Accepting removes the row, so it works once.
CREATE TABLE "org_invitation" (
  "id"         text PRIMARY KEY,
  "org_id"     text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "unit_id"    text NOT NULL DEFAULT '',
  "email"      text NOT NULL,
  "role"       text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "invited_by" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "org_invitation_org_id_idx" ON "org_invitation" ("org_id");
CREATE INDEX "org_invitation_expires_at_idx" ON "org_invitation" ("expires_at");
