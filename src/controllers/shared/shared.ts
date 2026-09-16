import { prisma } from "../../../lib/prisma";
import { Prisma } from "@generated/prisma/client";
import type { TransactionType } from "@generated/prisma/enums";
import { NotFoundError } from "../../errors";

/**
 * Every write that touches a balance runs inside an interactive transaction, so
 * the helpers below take whichever client is in scope: the tx client when there
 * is one, the plain client otherwise.
 */
export type DbClient = Prisma.TransactionClient | typeof prisma;

/**
 * Confirms the account exists and belongs to this user, so a record can't be
 * attached to someone else's account. Shared by the transactions controller
 * and anything else that references an accountId.
 */
export async function assertAccountOwned(
    accountId: string,
    userId: string,
    db: DbClient = prisma
) {
    const account = await db.financialAccount.findFirst({
        where: { id: accountId, userId },
        select: { id: true },
    });

    if (!account) throw new NotFoundError("Account not found");
}

/**
 * Same guard for the optional goal link: a transaction must not be able to
 * point at a goal belonging to somebody else. Only called when a goalId was
 * actually supplied - the relation is optional.
 */
export async function assertGoalOwned(
    goalId: string,
    userId: string,
    db: DbClient = prisma
) {
    const goal = await db.goals.findFirst({
        where: { id: goalId, userId },
        select: { id: true },
    });

    if (!goal) throw new NotFoundError("Goal not found");
}

/**
 * How one transaction moves its account's balance.
 *
 * INVESTMENT is deliberately neutral: the dashboard's income/expense/total
 * figures already ignore it, and a balance that counted it would disagree with
 * the charts. Change it here if investments should draw the account down.
 */
export function balanceDelta(
    type: TransactionType,
    amount: Prisma.Decimal | string
): Prisma.Decimal {
    const value = new Prisma.Decimal(amount);

    if (type === "DEPOSIT") return value;
    if (type === "EXPENSE") return value.negated();

    return new Prisma.Decimal(0);
}

/**
 * Applies a signed delta to an account balance. Uses `increment` rather than a
 * read-then-write so concurrent transactions on the same account can't clobber
 * each other. A zero delta - an edit that left type, amount and account alone -
 * skips the write entirely.
 */
export async function applyBalanceDelta(
    db: DbClient,
    accountId: string,
    delta: Prisma.Decimal
) {
    if (delta.isZero()) return;

    await db.financialAccount.update({
        where: { id: accountId },
        data: { balance: { increment: delta } },
    });
}

/**
 * Guards an upsert. A bare upsert on a client-supplied id would let one user
 * overwrite another's row, so an existing row's owner is checked first.
 *
 * Returns whether the row already exists, which the caller uses to pick
 * between 200 and 201.
 */
export async function assertUpsertAllowed(
    findOwner: (id: string) => Promise<{ userId: string } | null>,
    id: string,
    userId: string,
    notFoundMessage: string
): Promise<boolean> {
    const existing = await findOwner(id);

    if (existing && existing.userId !== userId) {
        throw new NotFoundError(notFoundMessage);
    }

    return Boolean(existing);
}
