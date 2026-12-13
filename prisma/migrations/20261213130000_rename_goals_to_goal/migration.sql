-- The Goals model is now Goal, and its table follows: renamed in place, with
-- its constraints and index, so no row is lost (Prisma's own diff would drop
-- and recreate the table).

ALTER TABLE "goals" RENAME TO "goal";
ALTER TABLE "goal" RENAME CONSTRAINT "goals_pkey" TO "goal_pkey";
ALTER TABLE "goal" RENAME CONSTRAINT "goals_userId_fkey" TO "goal_userId_fkey";
ALTER INDEX "goals_userId_idx" RENAME TO "goal_userId_idx";
