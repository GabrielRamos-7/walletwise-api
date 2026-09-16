import { z } from "zod";
import { GoalStatus } from "@generated/prisma/enums";
import {
    money,
    persistedFields,
    positiveMoney,
    wireDate,
    wireMoney,
} from "./common";
import { transactionResponseSchema } from "./transactions";

export const goalStatusSchema = z.enum(GoalStatus);

/** Documentation source of truth - see transactions.ts for the pattern. */
export const goalWireSchema = z.object({
    name: z.string().trim().min(1, "name is required").max(120),
    targetAmount: wireMoney,
    currentAmount: wireMoney.optional(),
    deadline: wireDate.nullish(),
    status: goalStatusSchema.optional(),
});

/**
 * Optionals are resolved to concrete values here rather than left as
 * `undefined`, which `exactOptionalPropertyTypes` would refuse to hand to
 * Prisma. Defaults mirror the ones in schema.prisma.
 */
export const goalBodySchema = goalWireSchema.extend({
    targetAmount: positiveMoney,
    // Progress may legitimately be zero, so this one allows it.
    currentAmount: money.optional().transform((value) => value ?? "0"),
    deadline: z.coerce
        .date()
        .nullish()
        .transform((value) => value ?? null),
    status: goalStatusSchema
        .optional()
        .transform((value) => value ?? GoalStatus.ACTIVE),
});

export type GoalBody = z.infer<typeof goalBodySchema>;

export const goalResponseSchema = goalWireSchema.extend({
    ...persistedFields,
    targetAmount: z.string().meta({
        description: "DECIMAL(12,2) serialised as a string.",
        examples: ["10000.00"],
    }),
    currentAmount: z.string().meta({ examples: ["2500.00"] }),
    status: goalStatusSchema,
});

/** Months while there is a month or more to run, weeks below that. */
export const goalTimeLeftSchema = z
    .object({
        unit: z.enum(["MONTHS", "WEEKS"]),
        value: z.number().int(),
        days: z
            .number()
            .int()
            .meta({ description: "Exact days left; negative once overdue." }),
        overdue: z.boolean(),
    })
    .meta({ description: "Null when the goal has no deadline." });

const contributionAmount = z.string().nullable().meta({
    description:
        "DECIMAL serialised as a string, or null when the goal has no deadline to schedule against.",
    examples: ["625.00"],
});

/** What GET /api/goals returns for each goal. */
export const goalSummaryResponseSchema = goalResponseSchema.extend({
    timeLeft: goalTimeLeftSchema.nullable(),
    requiredMonthlyContribution: contributionAmount.meta({
        description:
            "What is still outstanding, spread over the months that remain.",
    }),
    requiredWeeklyContribution: contributionAmount.meta({
        description:
            "What is still outstanding, spread over the weeks that remain.",
    }),
    plannedMonthlyContribution: contributionAmount.meta({
        description:
            "The original schedule: the full target spread over the whole life of the goal.",
    }),
    expectedContributionToDate: contributionAmount.meta({
        description:
            "What the user should have contributed by the end of the current month, at the planned monthly pace, counting every month since the goal was created.",
    }),
});

/** What GET /api/goals/{id} adds on top of the summary. */
export const goalDetailResponseSchema = goalSummaryResponseSchema.extend({
    remainingAmount: z.string().meta({
        description: "Target minus current, floored at zero.",
        examples: ["7500.00"],
    }),
    completionPercentage: z.number().meta({
        description:
            "currentAmount / targetAmount as a percentage. Not capped - an overfunded goal reports above 100.",
        examples: [25],
    }),
    recentTransactions: z
        .array(
            // Exactly the columns the controller selects - no userId or
            // timestamps, and no goalId since it is implied by the route.
            transactionResponseSchema.pick({
                id: true,
                accountId: true,
                name: true,
                type: true,
                amount: true,
                category: true,
                paymentMethod: true,
                date: true,
            })
        )
        .meta({
            description:
                "The 5 most recent transactions linked to this goal, newest first.",
        }),
});
