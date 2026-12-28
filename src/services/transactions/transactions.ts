import { Decimal } from "@prisma/client/runtime/index-browser";
import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { TransactionBody } from "../../schemas";
import {
    applyBalanceLegs,
    assertAccountOwned,
    assertGoalOwned,
    balanceLegs,
    negateLegs,
} from "../shared/shared";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";
import { invalidate, transactionScopes } from "../shared/cache";

export async function listTransactions(userId: string) {
    await syncRecurrentTransactions(userId);

    return prisma.transaction.findMany({
        where: { userId },
        orderBy: { date: "desc" },
    });
}

export async function createTransaction(input: TransactionBody, userId: string) {
    const created = await prisma.$transaction(async (tx) => {
        await assertAccountOwned(input.accountId, userId, tx);
        if (input.receivingAccountId) {
            await assertAccountOwned(input.receivingAccountId, userId, tx);
        }
        if (input.goalId) await assertGoalOwned(input.goalId, userId, tx);

        const transaction = await tx.transaction.create({
            data: { ...input, userId },
        });

        await applyBalanceLegs(tx, balanceLegs(input));

        return transaction;
    });

    await invalidate(userId, ...transactionScopes([created.date]));

    return created;
}

export async function upsertTransaction(
    id: string,
    input: TransactionBody,
    userId: string
) {
    const { previousDate, ...result } = await prisma.$transaction(async (tx) => {
        await assertAccountOwned(input.accountId, userId, tx);
        if (input.receivingAccountId) {
            await assertAccountOwned(input.receivingAccountId, userId, tx);
        }
        if (input.goalId) await assertGoalOwned(input.goalId, userId, tx);
        const existing = await tx.transaction.findUnique({
            where: { id },
            select: {
                userId: true,
                accountId: true,
                receivingAccountId: true,
                type: true,
                amount: true,
                date: true,
            },
        });

        if (existing && existing.userId !== userId) {
            throw new NotFoundError("Transaction not found");
        }

        const transaction = await tx.transaction.upsert({
            where: { id },
            update: input,
            create: { ...input, id, userId },
        });
        
        // Unwinding the old shape and applying the new one in one netted pass
        // covers every case: an account swap, a type change, or a transfer
        // whose two legs moved independently.
        await applyBalanceLegs(tx, [
            ...(existing ? negateLegs(balanceLegs(existing)) : []),
            ...balanceLegs(input),
        ]);

        return { transaction, created: !existing, previousDate: existing?.date };
    });

    // An edit can move a row between months, which makes both stale.
    const dates = [result.transaction.date, ...(previousDate ? [previousDate] : [])];
    await invalidate(userId, ...transactionScopes(dates));

    return result;
}

export async function deleteTransaction(id: string, userId: string) {
    const deletedDate = await prisma.$transaction(async (tx) => {
        const existing = await tx.transaction.findFirst({
            where: { id, userId },
            select: {
                accountId: true,
                receivingAccountId: true,
                type: true,
                amount: true,
                date: true,
            },
        });

        if (!existing) throw new NotFoundError("Transaction not found");

        await tx.transaction.delete({ where: { id } });

        await applyBalanceLegs(tx, negateLegs(balanceLegs(existing)));

        return existing.date;
    });

    await invalidate(userId, ...transactionScopes([deletedDate]));
}
