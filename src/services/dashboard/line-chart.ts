import { prisma } from "../../../lib/prisma";
import { parseIsoDay, today, utcDay } from "../../../lib/dates";
import { Prisma } from "@generated/prisma/client";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";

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
    /** "YYYY-MM" the chart ends on; the current month when absent. */
    month?: string | undefined,
    accountId?: string | undefined,
    rangeType?: "MONTHLY" | "DAILY" | undefined,
    rangeStartDate?: string | undefined,
    rangeEndDate?: string | undefined
}

type chartTransactions = {
    month: Date,
    income: Decimal,
    expenses: Decimal
    total: Decimal
}

/**
 * The query alone, for callers that already ran the recurrence sync.
 */
export async function queryLineChart(query: input, userId: string) {
    const { month, accountId, rangeType = "MONTHLY", rangeStartDate, rangeEndDate } = query

    const day = today()
    const [year, lineMonth] = month
        ? month.split("-").map(Number) as [number, number]
        : [day.getUTCFullYear(), day.getUTCMonth() + 1]

    const monthsShown = rangeType === "DAILY" ? 1 : DEFAULT_LINE_MONTHS
    let startDate = utcDay(year, lineMonth - monthsShown, 1)
    let endDate = utcDay(year, lineMonth, 1)

    if (rangeStartDate && rangeEndDate) {
        startDate = parseIsoDay(rangeStartDate)
        endDate = parseIsoDay(rangeEndDate, 1)
    }

    const bucket = Prisma.raw(`DATE_TRUNC('${DATE_TRUNC_UNIT[rangeType]}', "date")`)

    const accountScope = accountId
        ? Prisma.sql`AND "accountId" = ${accountId}`
        : Prisma.empty

    const chartTransactions = await prisma.$queryRaw<chartTransactions[]>(Prisma.sql`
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
            AND "date" >= ${startDate}
            AND "date" < ${endDate}
            ${accountScope}

        GROUP BY ${bucket}
        ORDER BY month ASC;
    `)

    return { chartTransactions }
}

export async function getLineChart(query: input, userId: string) {
    // Before any read, so due recurrences count in the chart.
    await syncRecurrentTransactions(userId)

    return queryLineChart(query, userId)
}
