import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { TransactionBody } from "../../schemas";
import { assertAccountOwned, assertUpsertAllowed } from "../shared/shared";

export function listTransactions(userId: string) {
    return prisma.transaction.findMany({
        where: { userId },
        orderBy: { date: "desc" },
    });
}

export async function createTransaction(input: TransactionBody, userId: string) {
    await assertAccountOwned(input.accountId, userId);

    return prisma.transaction.create({
        data: { ...input, userId },
    });
}

export async function upsertTransaction(
    id: string,
    input: TransactionBody,
    userId: string
) {
    await assertAccountOwned(input.accountId, userId);

    const existed = await assertUpsertAllowed(
        (rowId) =>
            prisma.transaction.findUnique({
                where: { id: rowId },
                select: { userId: true },
            }),
        id,
        userId,
        "Transaction not found"
    );

    const transaction = await prisma.transaction.upsert({
        where: { id },
        update: input,
        create: { ...input, id, userId },
    });

    return { transaction, created: !existed };
}

export async function deleteTransaction(id: string, userId: string) {
    const { count } = await prisma.transaction.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError("Transaction not found");
}
