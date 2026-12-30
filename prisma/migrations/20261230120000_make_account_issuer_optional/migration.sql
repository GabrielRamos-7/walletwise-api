-- better-auth no longer fills this in for e-mail sign-ups. Already so in the
-- development database, where it was changed without a migration.
ALTER TABLE "account" ALTER COLUMN "issuer" DROP NOT NULL;
