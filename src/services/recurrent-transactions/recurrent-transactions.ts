import { prisma } from "../../../lib/prisma";
import { today, utcDay } from "../../../lib/dates";
import { Prisma } from "@generated/prisma/client";
import type { RecurrentTransaction, TransactionCategory } from "@generated/prisma/client";
import { NotFoundError } from "../../errors";
import type { RecurrentTransactionBody } from "../../schemas";
import { assertAccountOwned, assertUpsertAllowed } from "../shared/shared";
import {
    dayOfMonthOf,
    lastOccurrenceBefore,
    nextOccurrence,
    occurrencesBetween,
} from "./schedule";
import { syncRecurrentTransactions } from "./sync";
import { assertCanCreateRecurrentTransaction } from "../shared/plan";
import { invalidate } from "../shared/cache";

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

/**
 * The stored rule plus the derived date the UI shows as "próxima". A paused
 * rule has none: its cursor is frozen in the past until it is resumed.
 */
function withNextOccurrence(rule: RecurrentTransaction) {
    return { ...rule, nextOccurrence: rule.active ? nextOccurrence(rule) : null };
}

/**
 * The repeat day defaults to the first occurrence's day. It is sent
 * explicitly only when that day does not exist in startDate's month - a rule
 * on the 31st that begins in November.
 */
function toData(input: RecurrentTransactionBody) {
    return { ...input, dayOfMonth: input.dayOfMonth ?? dayOfMonthOf(input.startDate) };
}

/** Rules by next occurrence; the ones with none (paused, ended) go last. */
function byNextOccurrence(
    a: { nextOccurrence: Date | null; name: string },
    b: { nextOccurrence: Date | null; name: string }
) {
    if (a.nextOccurrence && b.nextOccurrence) {
        return a.nextOccurrence.getTime() - b.nextOccurrence.getTime();
    }
    if (a.nextOccurrence || b.nextOccurrence) return a.nextOccurrence ? -1 : 1;
    return a.name.localeCompare(b.name, "pt-BR");
}

/**
 * Everything the Recorrentes page shows. The month figures are the user's
 * current month and count active rules only.
 *
 * An occurrence counts if it is still ahead (today onward) or if its row
 * really exists. A past one without a row was skipped while the rule was
 * paused, or its transaction was deleted - either way it did not happen.
 */
export async function listRecurrentTransactions(userId: string) {
    const day = today();
    const monthStart = utcDay(day.getUTCFullYear(), day.getUTCMonth(), 1);
    const nextMonthStart = utcDay(day.getUTCFullYear(), day.getUTCMonth() + 1, 1);

    const [rules, generatedRows] = await Promise.all([
        prisma.recurrentTransaction.findMany({ where: { userId } }),
        prisma.transaction.findMany({
            where: {
                userId,
                recurrentTransactionId: { not: null },
                date: { gte: monthStart, lt: nextMonthStart },
            },
            select: { recurrentTransactionId: true, date: true },
        }),
    ]);

    const generated = new Set(
        generatedRows.map((row) => `${row.recurrentTransactionId}|${row.date.getTime()}`)
    );

    let earnings = new Decimal(0);
    let expenses = new Decimal(0);
    let upcomingExpenses = new Decimal(0);
    let futureTotal = new Decimal(0);
    const byCategory = new Map<TransactionCategory, Decimal>();

    const occurrences = rules
        .filter((rule) => rule.active)
        .flatMap((rule) => {
            const isDeposit = rule.type === "RECURRENT_DEPOSIT";

            return occurrencesBetween(rule, monthStart, nextMonthStart).flatMap((date) => {
                const isGenerated = generated.has(`${rule.id}|${date.getTime()}`);
                const upcoming = date >= day;
                if (!upcoming && !isGenerated) return [];

                if (isDeposit) {
                    earnings = earnings.add(rule.amount);
                } else {
                    expenses = expenses.add(rule.amount);
                    byCategory.set(
                        rule.category,
                        (byCategory.get(rule.category) ?? new Decimal(0)).add(rule.amount)
                    );
                    if (upcoming) upcomingExpenses = upcomingExpenses.add(rule.amount);
                }
                if (upcoming) {
                    futureTotal = futureTotal.add(
                        isDeposit ? rule.amount : rule.amount.negated()
                    );
                }

                return [
                    {
                        date,
                        recurrentTransactionId: rule.id,
                        name: rule.name,
                        type: isDeposit ? ("DEPOSIT" as const) : ("EXPENSE" as const),
                        amount: rule.amount,
                        category: rule.category,
                        generated: isGenerated,
                    },
                ];
            });
        })
        .sort((a, b) => a.date.getTime() - b.date.getTime());

    const categories = [...byCategory]
        .map(([category, amount]) => ({ category, amount }))
        .sort((a, b) => b.amount.comparedTo(a.amount));

    return {
        month: monthStart.toISOString().slice(0, 7),
        summary: {
            earnings,
            expenses,
            total: earnings.minus(expenses),
            upcomingExpenses,
            futureTotal,
        },
        categories,
        occurrences,
        recurrentTransactions: rules.map(withNextOccurrence).sort(byNextOccurrence),
    };
}

export async function getRecurrentTransactionById(id: string, userId: string) {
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
    await assertCanCreateRecurrentTransaction(userId);

    const rule = await prisma.recurrentTransaction.create({
        data: { ...toData(input), userId },
    });
    await invalidate(userId, "recurrent");

    await syncRecurrentTransactions(rule.id);

    return getRecurrentTransactionById(rule.id, userId);
}

/**
 * Edits apply to future occurrences only. The generation cursor is kept, so
 * rows already created stay as they were and none is created twice - a moved
 * day simply takes effect from the next occurrence after the cursor. Pausing
 * is its own endpoint, so an edit leaves `active` alone.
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

    if (!existed) await assertCanCreateRecurrentTransaction(userId);

    await prisma.recurrentTransaction.upsert({
        where: { id },
        update: toData(input),
        create: { ...toData(input), id, userId },
    });
    await invalidate(userId, "recurrent");
    await syncRecurrentTransactions(id);

    return {
        recurrentTransaction: await getRecurrentTransactionById(id, userId),
        created: !existed,
    };
}

/**
 * Pauses or resumes a rule. Resuming moves the cursor past every occurrence
 * before today, so the months spent paused are not back-filled - "não gerará
 * novos lançamentos até ser retomada". Today's occurrence, if any, is still
 * generated by the sync that follows.
 */
export async function setRecurrentTransactionActive(
    id: string,
    active: boolean,
    userId: string
) {
    const rule = await prisma.recurrentTransaction.findFirst({
        where: { id, userId },
    });

    if (!rule) throw new NotFoundError("Recurrent transaction not found");

    let lastGeneratedDate = rule.lastGeneratedDate;

    if (active && !rule.active) {
        const skipTo = lastOccurrenceBefore(rule, today());
        if (skipTo && (!lastGeneratedDate || skipTo > lastGeneratedDate)) {
            lastGeneratedDate = skipTo;
        }
    }

    await prisma.recurrentTransaction.update({
        where: { id },
        data: { active, lastGeneratedDate },
    });
    await invalidate(userId, "recurrent");
    await syncRecurrentTransactions(id);

    return getRecurrentTransactionById(id, userId);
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

    // The rows it generated lose their link, in months not known here.
    await invalidate(userId, "all");
}
