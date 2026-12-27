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
import redisClient from "../../../lib/redis";

export async function listTransactions(userId: string) {
    await syncRecurrentTransactions(userId);

    const result = await prisma.transaction.findMany({
        where: { userId },
        orderBy: { date: "desc" },
    });

    redisClient.setEx(`transactions:${userId}`, 3600, JSON.stringify(result));

    return result
}

export async function createTransaction(input: TransactionBody, userId: string) {
    return prisma.$transaction(async (tx) => {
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
}

export async function upsertTransaction(
    id: string,
    input: TransactionBody,
    userId: string
) {
    return prisma.$transaction(async (tx) => {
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

        return { transaction, created: !existing };
    });
        
}

export async function deleteTransaction(id: string, userId: string) {
    await prisma.$transaction(async (tx) => {
        const existing = await tx.transaction.findFirst({
            where: { id, userId },
            select: {
                accountId: true,
                receivingAccountId: true,
                type: true,
                amount: true,
            },
        });

        if (!existing) throw new NotFoundError("Transaction not found");

        await tx.transaction.delete({ where: { id } });

        await applyBalanceLegs(tx, negateLegs(balanceLegs(existing)));
    });
}
