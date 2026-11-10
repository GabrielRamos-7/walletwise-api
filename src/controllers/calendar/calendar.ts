import { prisma } from "../../../lib/prisma";
import { today as todayDate } from "../../../lib/dates";
import { Prisma } from "@generated/prisma/client";
import type { RecurrenceFrequency, TransactionType } from "@generated/prisma/enums";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";
import { occurrencesBetween } from "../recurrent-transactions/schedule";
import { toEventResponse } from "./events";

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The month and the Monday-to-Sunday grid that shows it. Everything is UTC:
 * transaction dates are stored as UTC midnight, so local boundaries could drop
 * the 1st of the month on a server west of GMT.
 */
export function calendarRange(month: string) {
    const [year, monthNumber] = month.split("-").map(Number) as [number, number];

    const monthStart = new Date(Date.UTC(year, monthNumber - 1, 1));
    const nextMonthStart = new Date(Date.UTC(year, monthNumber, 1));

    // getUTCDay() is 0 for Sunday; shifting by 6 makes Monday 0.
    const leading = (monthStart.getUTCDay() + 6) % 7;
    const lastDay = new Date(nextMonthStart.getTime() - DAY_MS);
    const trailing = 6 - ((lastDay.getUTCDay() + 6) % 7);

    return {
        monthStart,
        nextMonthStart,
        gridStart: new Date(monthStart.getTime() - leading * DAY_MS),
        // Exclusive: the day after the grid's last Sunday.
        gridEnd: new Date(nextMonthStart.getTime() + trailing * DAY_MS),
    };
}

type CalendarTransaction = {
    id: string;
    name: string;
    date: Date;
    amount: Decimal;
    type: TransactionType;
    category: string;
    paymentMethod: string;
    accountId: string;
    accountName: string;
    recurrentTransactionId: string | null;
    frequency: RecurrenceFrequency | null;
    /** True for an upcoming recurrence occurrence that has no row yet. */
    projected: boolean;
};

/**
 * Same netting as the dashboard line chart: deposits in, expenses out,
 * everything else (transfers, investments) leaves the day's total alone.
 */
function signedAmount(transaction: { type: string; amount: Decimal }) {
    if (transaction.type === "DEPOSIT") return new Decimal(transaction.amount);
    if (transaction.type === "EXPENSE") return new Decimal(transaction.amount).negated();
    return new Decimal(0);
}

/**
 * One month of the calendar. Transactions cover the month itself; events and
 * goals cover the whole visible grid, so a range keeps drawing into the
 * neighbouring months' cells.
 *
 * Besides real rows, every active recurrence contributes its upcoming
 * occurrences this month as `projected` entries - the "previsto" the calendar
 * shows - so the month reads complete before the sync has reached those days.
 */
export async function getCalendarData(query: { month: string; }, userId: string) {
    const { monthStart, nextMonthStart, gridStart, gridEnd } = calendarRange(query.month)

    await syncRecurrentTransactions(userId)

    // The user's day; the UTC one is already tomorrow by evening west of GMT.
    const today = todayDate()

    const [transactions, rules, events, goals] = await Promise.all([
        prisma.transaction.findMany({
            where: {
                userId,
                date: {
                    gte: monthStart,
                    lt: nextMonthStart
                }
            },
            select: {
                id: true,
                name: true,
                date: true,
                amount: true,
                type: true,
                paymentMethod: true,
                category: true,
                accountId: true,
                recurrentTransactionId: true,
                account: { select: { name: true } },
                recurrentTransaction: { select: { frequency: true } },
            },
            orderBy: {
                date: "asc"
            }
        }),
        // Only a month that is not entirely behind us can have anything ahead.
        nextMonthStart > today
            ? prisma.recurrentTransaction.findMany({
                  where: { userId, active: true, startDate: { lt: nextMonthStart } },
                  include: { account: { select: { name: true } } },
              })
            : Promise.resolve([]),
        prisma.calendarEvent.findMany({
            where: {
                userId,
                startTime: { lt: gridEnd },
                endTime: { gte: gridStart }
            },
            orderBy: {
                startTime: "asc"
            }
        }),
        // Active goals with a deadline, drawn from creation to deadline.
        prisma.goals.findMany({
            where: {
                userId,
                status: "ACTIVE",
                createdAt: { lt: gridEnd },
                deadline: { not: null, gte: gridStart }
            },
            select: { id: true, name: true, color: true, createdAt: true, deadline: true },
            orderBy: {
                deadline: "asc"
            }
        })
    ])

    const rows: CalendarTransaction[] = transactions.map(({ account, recurrentTransaction, ...transaction }) => ({
        ...transaction,
        accountName: account.name,
        frequency: recurrentTransaction?.frequency ?? null,
        projected: false,
    }))

    const generated = new Set(
        rows
            .filter((row) => row.recurrentTransactionId)
            .map((row) => `${row.recurrentTransactionId}|${row.date.getTime()}`)
    )

    for (const rule of rules) {
        const upcoming = occurrencesBetween(rule, today > monthStart ? today : monthStart, nextMonthStart)

        for (const date of upcoming) {
            if (generated.has(`${rule.id}|${date.getTime()}`)) continue

            rows.push({
                id: `projected:${rule.id}:${date.toISOString().slice(0, 10)}`,
                name: rule.name,
                date,
                amount: rule.amount,
                type: rule.type === "RECURRENT_DEPOSIT" ? "DEPOSIT" : "EXPENSE",
                category: rule.category,
                paymentMethod: rule.paymentMethod,
                accountId: rule.accountId,
                accountName: rule.account.name,
                recurrentTransactionId: rule.id,
                frequency: rule.frequency,
                projected: true,
            })
        }
    }

    const groupedTransactions = rows.reduce((acc, transaction) => {
        const dateKey = transaction.date.toISOString().slice(0, 10);
        const day = acc[dateKey] ??= { total: new Decimal(0), transactions: [] };
        day.transactions.push(transaction);
        day.total = day.total.add(signedAmount(transaction));
        return acc;
    }, {} as Record<string, { total: Decimal, transactions: CalendarTransaction[] }>);

    return {
        month: query.month,
        gridStart,
        gridEnd,
        transactions: groupedTransactions,
        events: events.map(toEventResponse),
        goals: goals.map((goal) => ({
            id: goal.id,
            name: goal.name,
            color: goal.color,
            start: goal.createdAt,
            end: goal.deadline!,
        })),
    }
}
