import { Decimal } from "@prisma/client/runtime/index-browser";
import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { TransactionBody } from "../../schemas";
import {
    applyBalanceDelta,
    assertAccountOwned,
    assertGoalOwned,
    balanceDelta,
} from "../shared/shared";

export function listTransactions(userId: string) {
    return prisma.transaction.findMany({
        where: { userId },
        orderBy: { date: "desc" },
    });
}

export async function createTransaction(input: TransactionBody, userId: string) {
    return prisma.$transaction(async (tx) => {
        await assertAccountOwned(input.accountId, userId, tx);
        if (input.goalId) await assertGoalOwned(input.goalId, userId, tx);

        const transaction = await tx.transaction.create({
            data: { ...input, userId },
        });

        await applyBalanceDelta(
            tx,
            input.accountId,
            balanceDelta(input.type, input.amount)
        );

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
        if (input.goalId) await assertGoalOwned(input.goalId, userId, tx);
        const existing = await tx.transaction.findUnique({
            where: { id },
            select: {
                userId: true,
                accountId: true,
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
        
        const nextDelta = balanceDelta(input.type, input.amount);

        if (!existing) {
            await applyBalanceDelta(tx, input.accountId, nextDelta);
        } else {
            const previousDelta = balanceDelta(existing.type, existing.amount);

            if (existing.accountId === input.accountId) {
                // Only the difference moves, so an edit that left the amount
                // and type alone writes nothing.
                await applyBalanceDelta(
                    tx,
                    input.accountId,
                    nextDelta.minus(previousDelta)
                );
            } else {
                // Moved to another account: unwind it from the old one first.
                await applyBalanceDelta(
                    tx,
                    existing.accountId,
                    previousDelta.negated()
                );
                await applyBalanceDelta(tx, input.accountId, nextDelta);
            }
        }

        return { transaction, created: !existing };
    });
        
}

export async function deleteTransaction(id: string, userId: string) {
    await prisma.$transaction(async (tx) => {
        const existing = await tx.transaction.findFirst({
            where: { id, userId },
            select: { accountId: true, type: true, amount: true },
        });

        if (!existing) throw new NotFoundError("Transaction not found");

        await tx.transaction.delete({ where: { id } });

        await applyBalanceDelta(
            tx,
            existing.accountId,
            balanceDelta(existing.type, existing.amount).negated()
        );
    });
}
