import { prisma } from "../../../lib/prisma";
import type { RecurrentTransaction } from "@generated/prisma/client";
import { NotFoundError } from "../../errors";
import type { RecurrentTransactionBody } from "../../schemas";
import { assertAccountOwned, assertUpsertAllowed } from "../shared/shared";
import { dayOfMonthOf, nextOccurrence } from "./schedule";
import { syncRecurrentTransactions } from "./sync";

/** The stored rule plus the derived date the UI shows as "próxima". */
function withNextOccurrence(rule: RecurrentTransaction) {
    return { ...rule, nextOccurrence: nextOccurrence(rule) };
}

/** The repeat day is never sent: it is read off the first occurrence. */
function toData(input: RecurrentTransactionBody) {
    return { ...input, dayOfMonth: dayOfMonthOf(input.startDate) };
}

export async function listRecurrentTransactions(userId: string) {
    await syncRecurrentTransactions(userId);

    const rules = await prisma.recurrentTransaction.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
    });

    return rules.map(withNextOccurrence);
}

export async function getRecurrentTransactionById(id: string, userId: string) {
    await syncRecurrentTransactions(userId, id);

    const rule = await prisma.recurrentTransaction.findFirst({
        where: { id, userId },
    });

    if (!rule) throw new NotFoundError("Recurrent transaction not found");

    return withNextOccurrence(rule);
}

/**
 * Synced straight away, so a rule whose first occurrence is today produces
 * today's transaction in the same request rather than on the next read.
 */
export async function createRecurrentTransaction(
    input: RecurrentTransactionBody,
    userId: string
) {
    await assertAccountOwned(input.accountId, userId);

    const rule = await prisma.recurrentTransaction.create({
        data: { ...toData(input), userId },
    });

    return getRecurrentTransactionById(rule.id, userId);
}

/**
 * Edits apply to future occurrences only. The generation cursor is kept, so
 * rows already created stay as they were and none is created twice - a moved
 * day simply takes effect from the next occurrence after the cursor.
 */
export async function upsertRecurrentTransaction(
    id: string,
    input: RecurrentTransactionBody,
    userId: string
) {
    await assertAccountOwned(input.accountId, userId);

    const existed = await assertUpsertAllowed(
        (rowId) =>
            prisma.recurrentTransaction.findUnique({
                where: { id: rowId },
                select: { userId: true },
            }),
        id,
        userId,
        "Recurrent transaction not found"
    );

    await prisma.recurrentTransaction.upsert({
        where: { id },
        update: toData(input),
        create: { ...toData(input), id, userId },
    });

    return {
        recurrentTransaction: await getRecurrentTransactionById(id, userId),
        created: !existed,
    };
}

/**
 * Stops the recurrence. Transactions it already generated stay - and so does
 * their effect on the balance; they just lose the link (FK is SET NULL).
 */
export async function deleteRecurrentTransaction(id: string, userId: string) {
    const { count } = await prisma.recurrentTransaction.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError("Recurrent transaction not found");
}
