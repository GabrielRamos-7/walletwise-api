import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { AccountBody } from "../../schemas";
import { assertUpsertAllowed } from "../shared/shared";
import { invalidate } from "../shared/cache";
import { assertCanCreateAccount } from "../shared/plan";

export function listAccounts(userId: string) {
    return prisma.financialAccount.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
    });
}

export async function createAccount(input: AccountBody, userId: string) {
    await assertCanCreateAccount(userId);
    const account = await prisma.financialAccount.create({
        data: { ...input, userId },
    });
    await invalidate(userId, "accounts");

    return account;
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

    if (!existed) await assertCanCreateAccount(userId);

    const account = await prisma.financialAccount.upsert({
        where: { id },
        update: input,
        create: { ...input, id, userId },
    });
    await invalidate(userId, "accounts");

    return { account, created: !existed };
}

export async function deleteAccount(id: string, userId: string) {
    const { count } = await prisma.financialAccount.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError("Account not found");

    // Its transactions and recurrences go with it.
    await invalidate(userId, "all");
}
