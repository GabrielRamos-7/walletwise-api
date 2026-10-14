import { prisma } from "../../../lib/prisma";
import { Prisma } from "@generated/prisma/client";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

export async function getCalendarData(query: { month: string; }, userId: string) {
    const [year, monthNumber] = query.month.split("-").map(Number) as [number, number]

    const startDate = new Date(year, monthNumber - 1, 1)
    const endDate = new Date(year, monthNumber, 1)

    await syncRecurrentTransactions(userId)

    const [transactions, events, goals] = await Promise.all([
        prisma.transaction.findMany({
            where: {
                userId,
                date: {
                    gte: startDate,
                    lt: endDate
                }
            },
            select: {
                id: true,
                date: true,
                amount: true,
                type: true,
                paymentMethod: true,
                category: true,
                accountId: true
            },
            orderBy: {
                date: "asc"
            }
        }),
        prisma.calendarEvent.findMany({
            where: {
                userId,
                startTime: {
                    lt: endDate
                },
                endTime: {
                    gte: startDate
                }
            },
            orderBy: {
                startTime: "asc"
            }
        }),

        /*
         * A goal exists during the month if it was created before the month
         * ends and its deadline (if it has one) falls on or after the month
         * starts. A goal without a deadline is open-ended, so it overlaps
         * every month from its creation onwards.
         */
        prisma.goals.findMany({
            where: {
                userId,
                createdAt: {
                    lt: endDate
                },
                OR: [
                    { deadline: null },
                    { deadline: { gte: startDate } }
                ]
            },
            orderBy: {
                deadline: { sort: "asc", nulls: "last" }
            }
        })
    ])

    // Same netting as the dashboard line chart: deposits in, expenses out,
    // everything else (transfers, investments) leaves the day's total alone.
    const signedAmount = (transaction: { type: string, amount: Decimal }) => {
        if (transaction.type === "DEPOSIT") return new Decimal(transaction.amount)
        if (transaction.type === "EXPENSE") return new Decimal(transaction.amount).negated()
        return new Decimal(0)
    }

    const groupedTransactions = transactions.reduce((acc, transaction) => {
        const dateKey = transaction.date.toISOString().split('T')[0]!;
        const day = acc[dateKey] ??= { total: new Decimal(0), transactions: [] };
        day.transactions.push(transaction);
        day.total = day.total.add(signedAmount(transaction));
        return acc;
    }, {} as Record<string, { total: Decimal, transactions: typeof transactions }>);

    return {
        transactions: groupedTransactions,
        events: events,
        goals: goals
    }
}
