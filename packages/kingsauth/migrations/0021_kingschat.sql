-- KingsAuth 0021: sign in with KingsChat.

-- Someone who signs in with KingsChat may have no email address that
-- KingsChat has verified, so a user can now have none. A unique index still
-- keeps each address to one person.
ALTER TABLE "user" ALTER COLUMN "email" DROP NOT NULL;

-- KingsChat tokens, encrypted by the engine before they are stored. The
-- access token is kept so it can be handed to the app's server; the refresh
-- token never leaves the server.
ALTER TABLE "account" ADD COLUMN "access_token" text;
ALTER TABLE "account" ADD COLUMN "refresh_token" text;
ALTER TABLE "account" ADD COLUMN "access_token_expires_at" timestamptz;
