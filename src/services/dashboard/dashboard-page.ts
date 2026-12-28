import { prisma } from "../../../lib/prisma";
import { today, utcDay } from "../../../lib/dates";
import { Prisma } from "@generated/prisma/client";
import { listAccounts } from "../accounts/accounts";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";
import { occurrencesBetween } from "../recurrent-transactions/schedule";
import { queryLineChart } from "./line-chart";
import { queryCategoryChart } from "./category-chart";

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

type input = {
    accountId?: string | undefined
}
export async function getDashboardData(query: input, userId: string) {
    const { accountId } = query

    /*
     * Selecting an account narrows every panel that reads transactions - the
     * line chart, the category chart and the recent list - so the dashboard
     * never mixes one account's chart with another's numbers. The account list
     * itself stays unfiltered: it is the selector.
     */
    const accountWhere = accountId ? { accountId } : {}

    const day = today()
    const currentMonthStart = utcDay(day.getUTCFullYear(), day.getUTCMonth(), 1)
    const nextMonthStart = utcDay(day.getUTCFullYear(), day.getUTCMonth() + 1, 1)

    // Before any read, so due recurrences count in the balances and charts.
    await syncRecurrentTransactions(userId)

    const [accounts,{ chartTransactions },{ categories, percentagePerCategory },transactions,currentMonthTotals,recurrentExpenseRules] = await Promise.all([
        listAccounts(userId),

        // Both charts open on their defaults; other periods have their own endpoints.
        queryLineChart({ accountId }, userId),
        queryCategoryChart({ accountId }, userId),

        prisma.transaction.findMany({
            where:{
                userId,
                ...accountWhere
            },
            orderBy: {
                date: "desc"
            },
            take: 10
        }),

        /*
         * The calendar month happening now, deliberately independent of the
         * chart anchors: these two figures are a fixed "where I am this month"
         * reading that does not move when the user pages the charts back. They
         * do follow the account scope, like everything else here.
         */
        prisma.transaction.groupBy({
            by: ['type'],
            where: {
                userId,
                date: {
                    gte: currentMonthStart,
                    lt: nextMonthStart
                },
                ...accountWhere
            },
            _sum: {
                amount: true
            }
        }),

        prisma.recurrentTransaction.findMany({
            where: {
                userId,
                type: "RECURRENT_EXPENSE",
                active: true,
                ...accountWhere
            }
        })
    ])

    /*
     * Recurrent expenses still to be paid this month: occurrences of active
     * rules that fall later in the month and have not been generated yet. The
     * sync above already turned everything up to today into rows, so the
     * cursor check only guards against a rule generated ahead of the day.
     */
    const tomorrow = utcDay(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1)
    const pendingRecurrentExpenses = recurrentExpenseRules.reduce(
        (count, rule) =>
            count +
            occurrencesBetween(rule, tomorrow, nextMonthStart).filter(
                date => !rule.lastGeneratedDate || date > rule.lastGeneratedDate
            ).length,
        0
    )

    const sumOfType = (type: "DEPOSIT" | "EXPENSE") =>
        new Decimal(
            currentMonthTotals.find(row => row.type === type)?._sum.amount ?? 0
        )

    const currentMonthEarnings = sumOfType("DEPOSIT")
    const currentMonthExpenses = sumOfType("EXPENSE")

    const result = {
        accounts: accounts.map(account =>({
            id: account.id,
            name: account.name,
            type: account.type,
            institution: account.institution,
            balance: account.balance
        })),
        chartTransactions: chartTransactions,
        categories: categories,
        percentagePerCategory,
        currentMonthEarnings,
        currentMonthExpenses,
        pendingRecurrentExpenses,
        transactions: transactions.map(transaction =>({
            id: transaction.id,
            accountId: transaction.accountId,
            name: transaction.name,
            type: transaction.type,
            amount: transaction.amount,
            category: transaction.category,
            paymentMethod: transaction.paymentMethod,
            date: transaction.date
        }))
    }
    return result
}