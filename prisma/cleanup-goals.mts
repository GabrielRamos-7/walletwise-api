/**
 * Removes exactly what `seed-goals.mts` created and nothing else: only rows
 * whose id carries the `5eed...` marker. Pre-existing goals and transactions
 * are matched by neither prefix and are left alone.
 *
 *   npx tsx prisma/cleanup-goals.mts
 */
import { prisma } from "../lib/prisma";

const GOAL_PREFIX = "5eed0001-0000-4000-8000-";
const TX_PREFIX = "5eed0002-0000-4000-8000-";

// Transactions first: the FK is ON DELETE SET NULL, so dropping the goals
// first would orphan these rather than remove them.
const transactions = await prisma.transaction.deleteMany({
    where: { id: { startsWith: TX_PREFIX } },
});

const goals = await prisma.goals.deleteMany({
    where: { id: { startsWith: GOAL_PREFIX } },
});

console.log(`Deleted ${goals.count} seeded goals and ${transactions.count} seeded transactions.`);

await prisma.$disconnect();
