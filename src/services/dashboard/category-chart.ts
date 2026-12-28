import { prisma } from "../../../lib/prisma";
import { parseIsoDay, today, utcDay } from "../../../lib/dates";
import { Prisma } from "@generated/prisma/client";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

type input = {
    /** "YYYY-MM"; the current month when absent. */
    month?: string | undefined,
    accountId?: string | undefined,
    rangeStartDate?: string | undefined,
    rangeEndDate?: string | undefined
}

type percentagesPerCategory = {
    categoryPercentage: Decimal,
    categoryName: String
}

/**
 * The query alone, for callers that already ran the recurrence sync.
 */
export async function queryCategoryChart(query: input, userId: string) {
    const { month, accountId, rangeStartDate, rangeEndDate } = query

    const day = today()
    const [year, categoryMonth] = month
        ? month.split("-").map(Number) as [number, number]
        : [day.getUTCFullYear(), day.getUTCMonth() + 1]

    let startDate = utcDay(year, categoryMonth - 1, 1)
    let endDate = utcDay(year, categoryMonth, 1)

    if (rangeStartDate && rangeEndDate) {
        startDate = parseIsoDay(rangeStartDate)
        endDate = parseIsoDay(rangeEndDate, 1)
    }

    const categories = await prisma.transaction.groupBy({
        by: ['category'],
        where: {
            userId,
            date: {
                gte: startDate,
                lt: endDate
            },
            type: "EXPENSE",
            ...(accountId ? { accountId } : {})
        },
        _sum: {
            amount: true
        }
    })

    const categoryTotalExpense = categories.reduce(
        (total, category) => total.add(new Decimal(category._sum.amount ?? 0)),
        new Decimal(0)
    )

    const getPercentage = (categorySum: Decimal) => {
        // Every category can legitimately sum to 0.00, and Decimal throws on a
        // division by zero instead of returning NaN.
        if (categoryTotalExpense.isZero()) return new Decimal(0)
        return categorySum.dividedBy(categoryTotalExpense)
    }

    const percentagePerCategory: percentagesPerCategory[] = categories.map(category => ({
        categoryPercentage: getPercentage(new Decimal(category._sum.amount ?? 0)),
        categoryName: category.category
    }))

    return { categories, percentagePerCategory }
}

export async function getCategoryChart(query: input, userId: string) {
    // Before any read, so due recurrences count in the chart.
    await syncRecurrentTransactions(userId)

    return queryCategoryChart(query, userId)
}
