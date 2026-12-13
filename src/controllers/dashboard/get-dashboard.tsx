import { prisma } from "../../../lib/prisma";
import { parseIsoDay, today, utcDay } from "../../../lib/dates";
import { Prisma } from "@generated/prisma/client";
import { listAccounts } from "../accounts/accounts";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";
import { occurrencesBetween } from "../recurrent-transactions/schedule";

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

/**
 * DATE_TRUNC's unit has to be inlined into the SQL text rather than bound as a
 * parameter, so it is looked up here from the closed rangeType set - the query
 * never interpolates anything that came off the request.
 */
const DATE_TRUNC_UNIT = {
    MONTHLY: "month",
    DAILY: "day",
} as const;

/** Months shown by the line chart when no explicit range is picked. */
const DEFAULT_LINE_MONTHS = 4;

type input = {
    monthCategoryChart: string,
    monthLineChart: string,
    accountId?: string | undefined,
    rangeType: "MONTHLY" | "DAILY",
    lineRangeStartDate?: string | undefined,
    lineRangeEndDate?: string | undefined,
    categoryRangeStartDate?: string | undefined,
    categoryRangeEndDate?: string | undefined
}
type percentagesPerCategory = {
    categoryPercentage: Decimal,
    categoryName: String
}


type chartTransactions = {
    month: Date,
    income: Decimal,
    expenses: Decimal
    total: Decimal
}
export async function getDashboardData(query: input, userId: string) {
   const {monthCategoryChart,monthLineChart,accountId,rangeType,lineRangeStartDate,lineRangeEndDate,categoryRangeStartDate,categoryRangeEndDate} = query
    const [categoryChartYear, categoryMonth] = monthCategoryChart.split("-").map(Number) as [number, number]
    const [lineChartYear, lineMonth] = monthLineChart.split("-").map(Number) as [number, number]

    let startLineChartDate = utcDay(lineChartYear, lineMonth - DEFAULT_LINE_MONTHS, 1)
    let endLineChartDate = utcDay(lineChartYear, lineMonth, 1)
    if (rangeType === "DAILY"){
        startLineChartDate = utcDay(lineChartYear, lineMonth - 1, 1)
        endLineChartDate = utcDay(lineChartYear, lineMonth, 1)
    }

    let startCategoryDate = utcDay(categoryChartYear, categoryMonth - 1, 1)
    let endCategoryDate = utcDay(categoryChartYear, categoryMonth, 1)

    if (lineRangeStartDate && lineRangeEndDate){
        startLineChartDate = parseIsoDay(lineRangeStartDate)
        endLineChartDate = parseIsoDay(lineRangeEndDate, 1)
    }

    if (categoryRangeStartDate && categoryRangeEndDate){
        startCategoryDate = parseIsoDay(categoryRangeStartDate)
        endCategoryDate = parseIsoDay(categoryRangeEndDate, 1)
    }


    const bucket = Prisma.raw(`DATE_TRUNC('${DATE_TRUNC_UNIT[rangeType]}', "date")`)

    /*
     * Selecting an account narrows every panel that reads transactions - the
     * line chart, the category chart and the recent list - so the dashboard
     * never mixes one account's chart with another's numbers. The account list
     * itself stays unfiltered: it is the selector.
     */
    const accountScope = accountId
        ? Prisma.sql`AND "accountId" = ${accountId}`
        : Prisma.empty
    const accountWhere = accountId ? { accountId } : {}

    const day = today()
    const currentMonthStart = utcDay(day.getUTCFullYear(), day.getUTCMonth(), 1)
    const nextMonthStart = utcDay(day.getUTCFullYear(), day.getUTCMonth() + 1, 1)

    // Before any read, so due recurrences count in the balances and charts.
    await syncRecurrentTransactions(userId)

    const [accounts,chartTransactions ,categories,transactions,currentMonthTotals,recurrentExpenseRules] = await Promise.all([
        listAccounts(userId),

        prisma.$queryRaw<chartTransactions[]>(Prisma.sql`
            SELECT
                ${bucket} AS month,

                SUM(
                    CASE
                        WHEN type = 'DEPOSIT' THEN amount
                        ELSE 0
                    END
                ) AS income,

                SUM(
                    CASE
                        WHEN type = 'EXPENSE' THEN amount
                        ELSE 0
                    END
                ) AS expenses,

                SUM(
                    CASE
                        WHEN type = 'DEPOSIT' THEN amount
                        WHEN type = 'EXPENSE' THEN -amount
                        ELSE 0
                    END
                ) AS total

            FROM "Transaction"

            WHERE
                "userId" = ${userId}
                AND "date" >= ${startLineChartDate}
                AND "date" < ${endLineChartDate}
                ${accountScope}

            GROUP BY ${bucket}
            ORDER BY month ASC;
        `),

        prisma.transaction.groupBy({
            
            by: ['category'],
            
            where:{
                userId,
                date: {
                    gte: startCategoryDate,
                    lt: endCategoryDate
                },
                type: "EXPENSE",
                ...accountWhere
            },
            _sum: {
                amount: true
            }
        }),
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





    let categoryTotalExpense = new Decimal(0)

    if (categories.length){
        categories.forEach(category => {
            const categorySum = new Decimal(category._sum.amount ?? 0)
            categoryTotalExpense = categoryTotalExpense.add(categorySum)
        });
    }

    const percentagePerCategory: percentagesPerCategory[] = []
    const getPercentage=(categorySum: Decimal, categoryTotalExpense: Decimal) =>{
        // Every category can legitimately sum to 0.00, and Decimal throws on a
        // division by zero instead of returning NaN.
        if (categoryTotalExpense.isZero()) return new Decimal(0)
        return categorySum.dividedBy(categoryTotalExpense)
    }
    const getPercentagePerCategory = (categoryName: String,categorySum: Decimal) =>{
        percentagePerCategory.push({
            categoryPercentage: getPercentage(categorySum, categoryTotalExpense),
            categoryName: categoryName
        })
    }

    categories.forEach(category => {
        getPercentagePerCategory(category.category,new Decimal(category._sum.amount ?? 0))

    });


    return {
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
}

