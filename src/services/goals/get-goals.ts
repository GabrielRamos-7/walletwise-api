import { prisma } from "../../../lib/prisma";
import { calendarDayOf, today, utcDay } from "../../../lib/dates";
import { Prisma } from "@generated/prisma/client";
import { NotFoundError } from "../../errors";

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_PER_WEEK = 7;

type GoalRow = {
    targetAmount: Decimal;
    currentAmount: Decimal;
    deadline: Date | null;
    createdAt: Date;
};

/**
 * A goal's balance is its opening figure plus everything contributed since -
 * never a stored running total. That is what makes editing or removing a
 * contribution move the progress bar, the drift and the status with it.
 */
function currentAmountOf(
    goal: { initialAmount: Decimal },
    contributed: Decimal
): Decimal {
    return new Decimal(goal.initialAmount).add(contributed);
}

export type TimeLeft = {
    unit: "MONTHS" | "WEEKS";
    value: number;
    days: number;
    overdue: boolean;
};


/*
 * Every date below is a calendar day stored as UTC midnight - the deadline,
 * `today` and `createdAt` reduced to its day - so they compare on UTC fields.
 * Local getters on the deadline, or a raw instant against it, would make it
 * fall a day early west of GMT.
 */
function wholeMonthsBetween(from: Date, to: Date): number {
    const months =
        (to.getUTCFullYear() - from.getUTCFullYear()) * 12 +
        (to.getUTCMonth() - from.getUTCMonth());

    // A part month does not count: 31 Jan -> 28 Feb is zero whole months.
    return to.getUTCDate() < from.getUTCDate() ? months - 1 : months;
}

/** Whole days from one day to another: 0 on the deadline itself. */
function daysBetween(from: Date, to: Date): number {
    return Math.round((to.getTime() - from.getTime()) / DAY_MS);
}

/**
 * Contributions round up. Rounding a required instalment down would leave the
 * goal a few cents short of its target at the end of the schedule.
 */
function asMoney(value: Decimal): Decimal {
    return value.toDecimalPlaces(2, Decimal.ROUND_UP);
}

/** Never negative: an overfunded goal needs nothing further, not a refund. */
function remainingAmount(goal: GoalRow): Decimal {
    const outstanding = new Decimal(goal.targetAmount).minus(
        goal.currentAmount
    );

    return outstanding.isNegative() ? new Decimal(0) : outstanding;
}


/** The deadline day itself is still in time; overdue starts the day after. */
function timeLeft(deadline: Date | null, today: Date): TimeLeft | null {
    if (!deadline) return null;

    const days = daysBetween(today, deadline);

    if (days < 0) return { unit: "WEEKS", value: 0, days, overdue: true };

    const months = wholeMonthsBetween(today, deadline);

    return months >= 1
        ? { unit: "MONTHS", value: months, days, overdue: false }
        : {
              unit: "WEEKS",
              value: Math.max(1, Math.ceil(days / DAYS_PER_WEEK)),
              days,
              overdue: false,
          };
}


function contributions(goal: GoalRow, today: Date) {
    if (!goal.deadline) {
        return {
            requiredMonthlyContribution: null,
            requiredWeeklyContribution: null,
            plannedMonthlyContribution: null,
            expectedContributionToDate: null,
        };
    }

    const remaining = remainingAmount(goal);

    // Floored at one period: a goal due this month - or already overdue -
    // needs the whole remainder now, and must not divide by zero.
    const monthsLeft = Math.max(1, wholeMonthsBetween(today, goal.deadline));
    const weeksLeft = Math.max(
        1,
        Math.ceil(daysBetween(today, goal.deadline) / DAYS_PER_WEEK)
    );

    const created = calendarDayOf(goal.createdAt);
    const totalMonths = Math.max(
        1,
        wholeMonthsBetween(created, goal.deadline)
    );
    const plannedMonthly = new Decimal(goal.targetAmount).dividedBy(
        totalMonths
    );

    const monthsElapsed = Math.min(
        totalMonths,
        Math.max(1, wholeMonthsBetween(created, today) + 1)
    );

    return {
        requiredMonthlyContribution: asMoney(remaining.dividedBy(monthsLeft)),
        requiredWeeklyContribution: asMoney(remaining.dividedBy(weeksLeft)),
        plannedMonthlyContribution: asMoney(plannedMonthly),
        expectedContributionToDate: asMoney(
            plannedMonthly.times(monthsElapsed)
        ),
    };
}

/** The goal row plus everything derived from it that both endpoints return. */
function summarise<T extends GoalRow>(goal: T, today: Date) {
    return {
        ...goal,
        timeLeft: timeLeft(goal.deadline, today),
        ...contributions(goal, today),
    };
}

export async function getGoals(userId: string) {
    // One groupBy for every goal's ledger rather than a query per goal.
    const [goals, contributed] = await Promise.all([
        prisma.goal.findMany({
            where: { userId },
            orderBy: { createdAt: "desc" },
        }),
        prisma.transaction.groupBy({
            by: ["goalId"],
            where: { userId, goalId: { not: null } },
            _sum: { amount: true },
        }),
    ]);

    const sums = new Map(
        contributed.map((row) => [row.goalId, row._sum.amount])
    );

    // One clock for the whole list, so every row is measured from the same
    // day and two goals with the same deadline can't disagree.
    const day = today();

    return goals.map((goal) =>
        summarise(
            {
                ...goal,
                currentAmount: currentAmountOf(
                    goal,
                    new Decimal(sums.get(goal.id) ?? 0)
                ),
            },
            day
        )
    );
}

export async function getGoalById(id: string, userId: string) {
    const goal = await prisma.goal.findFirst({ where: { id, userId } });

    if (!goal) throw new NotFoundError("Goal not found");

    // The whole ledger, not a window: the drawer reports a count and a total
    // over this list, and both would be wrong if it were truncated.
    const contributions = await prisma.transaction.findMany({
        where: { goalId: id, userId },
        orderBy: { date: "desc" },
        select: {
            id: true,
            accountId: true,
            name: true,
            type: true,
            amount: true,
            category: true,
            paymentMethod: true,
            date: true,
        },
    });

    const contributed = contributions.reduce(
        (sum, entry) => sum.add(entry.amount),
        new Decimal(0)
    );

    const withBalance = {
        ...goal,
        currentAmount: currentAmountOf(goal, contributed),
    };

    const target = new Decimal(goal.targetAmount);

    const completionPercentage = target.isZero()
        ? 0
        : new Decimal(withBalance.currentAmount)
              .dividedBy(target)
              .times(100)
              .toDecimalPlaces(2)
              .toNumber();

    return {
        ...summarise(withBalance, today()),
        remainingAmount: remainingAmount(withBalance),
        completionPercentage,
        contributions,
    };
}

/**
 * Every user's active goals whose deadline is exactly a week from today, and
 * which still need money. For the daily reminder job, so not scoped to a user.
 */
export async function findGoalsEndingInAWeek() {
    const day = today();
    const inDays = (offset: number) =>
        utcDay(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + offset);

    const goals = await prisma.goal.findMany({
        // A range, in case a deadline was stored with a time of day.
        where: { status: "ACTIVE", deadline: { gte: inDays(DAYS_PER_WEEK), lt: inDays(DAYS_PER_WEEK + 1) } },
    });
    if (goals.length === 0) return [];

    const contributed = await prisma.transaction.groupBy({
        by: ["goalId"],
        where: { goalId: { in: goals.map((goal) => goal.id) } },
        _sum: { amount: true },
    });
    const sums = new Map(contributed.map((row) => [row.goalId, row._sum.amount]));

    return goals.flatMap((goal) => {
        const remaining = remainingAmount({
            ...goal,
            currentAmount: currentAmountOf(goal, new Decimal(sums.get(goal.id) ?? 0)),
        });

        return remaining.isZero()
            ? []
            : [{ id: goal.id, userId: goal.userId, name: goal.name, deadline: goal.deadline!, remaining }];
    });
}
