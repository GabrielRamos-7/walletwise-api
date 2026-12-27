import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { AccountBody } from "../../schemas";
import { assertUpsertAllowed } from "../shared/shared";

export function listAccounts(userId: string) {
    return prisma.financialAccount.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
    });
}

export function createAccount(input: AccountBody, userId: string) {
    return prisma.financialAccount.create({
        data: { ...input, userId },
    });
}

export async function upsertAccount(
    id: string,
    input: AccountBody,
    userId: string
) {
    const existed = await assertUpsertAllowed(
        (rowId) =>
            prisma.financialAccount.findUnique({
                where: { id: rowId },
                select: { userId: true },
            }),
        id,
        userId,
        "Account not found"
    );

    const account = await prisma.financialAccount.upsert({
        where: { id },
        update: input,
        create: { ...input, id, userId },
    });

    return { account, created: !existed };
}

export async function deleteAccount(id: string, userId: string) {
    const { count } = await prisma.financialAccount.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError("Account not found");
}
