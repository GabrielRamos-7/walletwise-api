import { prisma } from "../../../lib/prisma";
import { today } from "../../../lib/dates";
import type { TransactionType } from "@generated/prisma/enums";
import { applyBalanceLegs, balanceLegs } from "../shared/shared";
import { dueOccurrences } from "./schedule";
import { invalidate, transactionScopes } from "../shared/cache";

/** What a rule's type becomes on the rows it generates. */
function generatedType(type: TransactionType): TransactionType {
    if (type === "RECURRENT_DEPOSIT") return "DEPOSIT";
    if (type === "RECURRENT_EXPENSE") return "EXPENSE";

    throw new Error(`Not a recurrent transaction type: ${type}`);
}

/**
 * Turns every occurrence that has come due into a real Transaction, moving
 * the account balance exactly as a hand-entered one would.
 *
 * There is no scheduler: this runs at the start of every read that shows
 * transactions or balances, so whatever fell due since the last visit is
 * caught up on the next one - however long the gap.
 *
 * Pass `ruleId` to sync a single rule, e.g. right after creating it.
 */
export async function syncRecurrentTransactions(userId: string, ruleId?: string) {
    // The user's day, not the instant: against UTC-midnight occurrences, the
    // instant would make tomorrow's come due in the evening west of GMT.
    const day = today();

    const rules = await prisma.recurrentTransaction.findMany({
        where: {
            userId,
            // A paused rule generates nothing until it is resumed.
            active: true,
            startDate: { lte: day },
            ...(ruleId ? { id: ruleId } : {}),
        },
    });

    for (const rule of rules) {
        const due = dueOccurrences(rule, day);
        const newest = due.at(-1);

        if (!newest) continue;

        const generated = await prisma.$transaction(async (tx) => {
            // Compare-and-set on the cursor: two requests racing on the same
            // rule both match the old value, but only the first update still
            // matches once it commits, so the loser generates nothing.
            const { count } = await tx.recurrentTransaction.updateMany({
                where: { id: rule.id, lastGeneratedDate: rule.lastGeneratedDate },
                data: { lastGeneratedDate: newest },
            });

            if (count === 0) return false;

            const rows = due.map((date) => ({
                userId,
                accountId: rule.accountId,
                name: rule.name,
                type: generatedType(rule.type),
                amount: rule.amount,
                category: rule.category,
                paymentMethod: rule.paymentMethod,
                date,
                recurrentTransactionId: rule.id,
            }));

            await tx.transaction.createMany({ data: rows });

            await applyBalanceLegs(tx, rows.flatMap(balanceLegs));

            return true;
        });

        if (generated) {
            await invalidate(userId, "recurrent", ...transactionScopes(due));
        }
    }
}
