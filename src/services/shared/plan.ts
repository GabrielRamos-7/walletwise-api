import { today } from "../../../lib/dates";
import { prisma } from "../../../lib/prisma";
import { PlanLimitError } from "../../errors";
import type { DbClient } from "./shared";

export type Plan = "free" | "pro";

/** `null` is unlimited. */
export const PLAN_LIMITS: Record<
    Plan,
    { accounts: number | null; recurrentTransactions: number | null; aiMessagesPerDay: number }
> = {
    free: { accounts: 2, recurrentTransactions: 5, aiMessagesPerDay: 10 },
    pro: { accounts: null, recurrentTransactions: null, aiMessagesPerDay: 30 },
};

/**
 * Pro while a subscription is active or in a trial. `referenceId` is the user
 * id (Better Auth stripe plugin). A subscription set to cancel at period end
 * stays "active" until then, so it keeps Pro until it really ends.
 */
export async function getPlan(userId: string, db: DbClient = prisma): Promise<Plan> {
    const subscription = await db.subscription.findFirst({
        where: { referenceId: userId, status: { in: ["active", "trialing"] } },
        select: { id: true },
    });

    return subscription ? "pro" : "free";
}

export async function assertCanCreateAccount(userId: string) {
    const limit = PLAN_LIMITS[await getPlan(userId)].accounts;
    if (limit === null) return;

    const count = await prisma.financialAccount.count({ where: { userId } });
    if (count >= limit) {
        throw new PlanLimitError(
            `The free plan allows up to ${limit} accounts. Upgrade to Pro for unlimited accounts.`
        );
    }
}

export async function assertCanCreateRecurrentTransaction(userId: string) {
    const limit = PLAN_LIMITS[await getPlan(userId)].recurrentTransactions;
    if (limit === null) return;

    const count = await prisma.recurrentTransaction.count({ where: { userId } });
    if (count >= limit) {
        throw new PlanLimitError(
            `The free plan allows up to ${limit} recurrent transactions. Upgrade to Pro for unlimited ones.`
        );
    }
}

/** Messages the user has sent today, in their own time zone. */
export async function countAiMessagesToday(userId: string) {
    const usage = await prisma.aiUsage.findUnique({
        where: { userId_day: { userId, day: today() } },
        select: { count: true },
    });

    return usage?.count ?? 0;
}

/**
 * Takes one message from today's allowance, or throws. Check and increment are
 * a single statement, so simultaneous sends cannot both take the last one.
 * Pass the transaction that saves the message: if the save fails, the
 * allowance is given back with it.
 */
export async function consumeAiMessage(userId: string, db: DbClient = prisma) {
    const limit = PLAN_LIMITS[await getPlan(userId, db)].aiMessagesPerDay;
    const day = today().toISOString().slice(0, 10);

    const rows = await db.$executeRaw`
        INSERT INTO "ai_usage" ("userId", "day", "count")
        VALUES (${userId}, ${day}::date, 1)
        ON CONFLICT ("userId", "day") DO UPDATE SET "count" = "ai_usage"."count" + 1
        WHERE "ai_usage"."count" < ${limit}
    `;

    if (rows === 0) {
        throw new PlanLimitError(
            `You have reached today's limit of ${limit} AI messages. It resets at midnight.`
        );
    }
}
