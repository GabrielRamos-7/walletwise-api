import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";

/**
 * Confirms the account exists and belongs to this user, so a record can't be
 * attached to someone else's account. Shared by the transactions controller
 * and anything else that references an accountId.
 */
export async function assertAccountOwned(accountId: string, userId: string) {
    const account = await prisma.financialAccount.findFirst({
        where: { id: accountId, userId },
        select: { id: true },
    });

    if (!account) throw new NotFoundError("Account not found");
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
