import { calendarDayOf, today } from "../../../lib/dates";
import { prisma } from "../../../lib/prisma";
import { PlanLimitError } from "../../errors";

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
export async function getPlan(userId: string): Promise<Plan> {
    const subscription = await prisma.subscription.findFirst({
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
    // A day is at most 25h long; the filter below makes it exact.
    const since = new Date(Date.now() - 36 * 60 * 60 * 1000);
    const rows = await prisma.chatMessage.findMany({
        where: { role: "USER", createdAt: { gte: since }, conversation: { userId } },
        select: { createdAt: true },
    });

    const day = today().getTime();
    return rows.filter((row) => calendarDayOf(row.createdAt).getTime() === day).length;
}

export async function assertCanSendAiMessage(userId: string) {
    const limit = PLAN_LIMITS[await getPlan(userId)].aiMessagesPerDay;

    if ((await countAiMessagesToday(userId)) >= limit) {
        throw new PlanLimitError(
            `You have reached today's limit of ${limit} AI messages. It resets at midnight.`
        );
    }
}
