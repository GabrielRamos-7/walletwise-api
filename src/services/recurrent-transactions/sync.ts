import { prisma } from "../../../lib/prisma";
import { today } from "../../../lib/dates";
import type { TransactionType } from "@generated/prisma/enums";
import { applyBalanceLegs, balanceLegs } from "../shared/shared";
import { dueOccurrences } from "./schedule";
import { invalidate, transactionScopes } from "../shared/cache";
import { notificationQueue } from "../../../lib/queues/notification.queue";


/** What a rule's type becomes on the rows it generates. */
function generatedType(type: TransactionType): TransactionType {
    if (type === "RECURRENT_DEPOSIT") return "DEPOSIT";
    if (type === "RECURRENT_EXPENSE") return "EXPENSE";

    throw new Error(`Not a recurrent transaction type: ${type}`);
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** The notification text for what a rule just posted. */
function announcement(type: TransactionType, amount: string, occurrences: number) {
    const noun = type === "RECURRENT_DEPOSIT" ? "receita" : "despesa";
    const value = brl.format(Number(amount));

    return occurrences === 1
        ? `${noun === "receita" ? "Receita" : "Despesa"} recorrente de ${value} lançada.`
        : `${occurrences} ${noun}s recorrentes de ${value} lançadas.`;
}

/**
 * Turns every occurrence that has come due into a real Transaction, moving
 * the account balance exactly as a hand-entered one would.
 *
 * Run by the worker's scheduler (lib/queues/schedulers.ts) for every rule, so
 * whatever fell due while it was down is caught up on the next run - however
 * long the gap.
 *
 * Pass `ruleId` to sync a single rule, e.g. right after creating it.
 */
export async function syncRecurrentTransactions( ruleId?: string) {
    // The user's day, not the instant: against UTC-midnight occurrences, the
    // instant would make tomorrow's come due in the evening west of GMT.
    const day = today();
    const rules = await prisma.recurrentTransaction.findMany({
        where: {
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
                userId:rule.userId,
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

        // Only the run that actually created the rows announces them.
        if (generated) {
            await invalidate(rule.userId, "recurrent", ...transactionScopes(due));

            await notificationQueue.add("transaction-created", {
                userId: rule.userId,
                title: rule.name,
                message: announcement(rule.type, rule.amount.toString(), due.length),
                type: "RECURRENCE",
            });
        }
    }
}
