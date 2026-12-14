-- The baseline created "title" as nullable, but schema.prisma (and the live
-- database) have it required. Backfill first so this also applies cleanly
-- anywhere a conversation was left without a title.
UPDATE "ChatConversation" SET "title" = 'Nova conversa' WHERE "title" IS NULL;

ALTER TABLE "ChatConversation" ALTER COLUMN "title" SET NOT NULL;
