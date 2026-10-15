import { z } from "zod";
import { RecurrenceFrequency, TransactionType } from "@generated/prisma/enums";
import { persistedFields, positiveMoney, wireDate, wireMoney, wireTimestamp } from "./common";
import {
    paymentMethodSchema,
    transactionCategorySchema,
    transactionTypeSchema,
} from "./transactions";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The only two types a rule can carry; the rows it generates are DEPOSIT/EXPENSE. */
export const RECURRENT_TRANSACTION_TYPES = [
    TransactionType.RECURRENT_DEPOSIT,
    TransactionType.RECURRENT_EXPENSE,
] as const;

export const recurrentTransactionTypeSchema = z.enum(RECURRENT_TRANSACTION_TYPES);
export const recurrenceFrequencySchema = z.enum(RecurrenceFrequency);

/** Documentation source of truth - see transactions.ts for the pattern. */
export const recurrentTransactionWireSchema = z.object({
    accountId: z.uuid("accountId must be a valid uuid"),
    name: z.string().trim().min(1, "name is required").max(120),
    type: recurrentTransactionTypeSchema,
    amount: wireMoney,
    category: transactionCategorySchema,
    paymentMethod: paymentMethodSchema,
    frequency: recurrenceFrequencySchema,
    startDate: wireDate.meta({
        description:
            "The first occurrence. Its month is the one an ANNUALLY rule repeats in.",
    }),
    dayOfMonth: z.number().int().min(1).max(31).optional().meta({
        description:
            "The day every occurrence falls on, clamped to the last day in shorter months. Defaults to startDate's day; send it when that day does not exist in startDate's month (31 starting in November).",
    }),
});

/** Last day of the (UTC) month `date` falls in. */
function daysInMonthOf(date: Date) {
    return new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
    ).getUTCDate();
}

/** Shared by create and update. */
export const recurrentTransactionBodySchema = recurrentTransactionWireSchema
    .extend({
        amount: positiveMoney,
        startDate: z.coerce.date(),
    })
    // Both are set by the system from a transaction's own shape - a goal
    // contribution or a transfer - which a recurrence never is.
    .refine(
        (body) => body.category !== "GOALS" && body.category !== "BANK_TRANSFER",
        {
            message: "category is not selectable for a recurrent transaction",
            path: ["category"],
        }
    )
    .refine((body) => body.paymentMethod !== "GOAL_TRANSFER", {
        message: "paymentMethod is not selectable for a recurrent transaction",
        path: ["paymentMethod"],
    })
    // startDate is itself occurrence 0, so it must sit on the repeat day.
    .refine(
        (body) =>
            body.dayOfMonth === undefined ||
            body.startDate.getUTCDate() ===
                Math.min(body.dayOfMonth, daysInMonthOf(body.startDate)),
        {
            message: "startDate must fall on dayOfMonth (or its month's last day)",
            path: ["startDate"],
        }
    );

/**
 * Creating adds one rule: a past start would back-fill occurrences the user
 * never asked for. An edit is exempt - its startDate is usually long gone, and
 * the generation cursor already stops it back-filling. The one-day slack
 * absorbs a client behind UTC, whose "today" is already yesterday here.
 */
export const recurrentTransactionCreateSchema = recurrentTransactionBodySchema.refine(
    (body) => body.startDate.getTime() >= Date.now() - 2 * DAY_MS,
    { message: "startDate must not be in the past", path: ["startDate"] }
);

export type RecurrentTransactionBody = z.infer<typeof recurrentTransactionBodySchema>;

export const recurrentTransactionActiveSchema = z.object({
    active: z.boolean().meta({
        description:
            "false pauses the rule; true resumes it without back-filling the occurrences missed while paused.",
    }),
});

export const recurrentTransactionResponseSchema = recurrentTransactionWireSchema.extend({
    ...persistedFields,
    amount: z.string().meta({
        description: "DECIMAL(10,2) serialised as a string.",
        examples: ["120.00"],
    }),
    startDate: wireTimestamp,
    dayOfMonth: z.number().int().min(1).max(31).meta({
        description: "Clamped to the last day in shorter months.",
    }),
    endDate: wireTimestamp.nullable(),
    lastGeneratedDate: wireTimestamp.nullable().meta({
        description: "The newest occurrence already created as a transaction.",
    }),
    active: z.boolean(),
    nextOccurrence: wireTimestamp.nullable().meta({
        description:
            "Derived: the next occurrence not yet created, or null once past endDate.",
    }),
});

const summaryAmount = z.string().meta({
    description: "DECIMAL serialised as a string.",
    examples: ["1500.00"],
});

/**
 * What GET /api/recurrent-transactions returns. Everything except the rule
 * list is the current (UTC) month and counts active rules only.
 */
export const recurrentTransactionMonthResponseSchema = z.object({
    month: z.string().meta({ examples: ["2026-10"] }),
    summary: z.object({
        earnings: summaryAmount.meta({
            description: "Every deposit occurrence this month, generated or not.",
        }),
        expenses: summaryAmount.meta({
            description: "Every expense occurrence this month, generated or not.",
        }),
        total: summaryAmount.meta({ description: "earnings minus expenses." }),
        upcomingExpenses: summaryAmount.meta({
            description: "Expense occurrences from today to the end of the month.",
        }),
        futureTotal: summaryAmount.meta({
            description:
                "Net (deposits minus expenses) of the occurrences from today to the end of the month.",
        }),
    }),
    categories: z
        .array(
            z.object({ category: transactionCategorySchema, amount: summaryAmount })
        )
        .meta({ description: "This month's expense occurrences by category, largest first." }),
    occurrences: z
        .array(
            z.object({
                date: wireTimestamp,
                recurrentTransactionId: z.uuid(),
                name: z.string(),
                type: transactionTypeSchema,
                amount: summaryAmount,
                category: transactionCategorySchema,
                generated: z.boolean().meta({
                    description: "True once the occurrence exists as a transaction.",
                }),
            })
        )
        .meta({ description: "Every occurrence this month, oldest first." }),
    recurrentTransactions: z.array(recurrentTransactionResponseSchema).meta({
        description:
            "Every rule, active and paused, by next occurrence (ended rules last).",
    }),
});
