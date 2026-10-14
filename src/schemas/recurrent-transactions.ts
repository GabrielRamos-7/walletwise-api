import { z } from "zod";
import { RecurrenceFrequency, TransactionType } from "@generated/prisma/enums";
import { persistedFields, positiveMoney, wireDate, wireMoney, wireTimestamp } from "./common";
import { paymentMethodSchema, transactionCategorySchema } from "./transactions";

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
            "The first occurrence. Its day of the month (and, for ANNUALLY, its month) is the one every later occurrence repeats on.",
    }),
});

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
    // A past start would back-fill occurrences the user never asked for. The
    // one-day slack absorbs the client being behind UTC: a bare date arrives as
    // UTC midnight, which is "yesterday" for a server already past midnight.
    .refine((body) => body.startDate.getTime() >= Date.now() - 2 * DAY_MS, {
        message: "startDate must not be in the past",
        path: ["startDate"],
    });

export type RecurrentTransactionBody = z.infer<typeof recurrentTransactionBodySchema>;

export const recurrentTransactionResponseSchema = recurrentTransactionWireSchema.extend({
    ...persistedFields,
    amount: z.string().meta({
        description: "DECIMAL(10,2) serialised as a string.",
        examples: ["120.00"],
    }),
    startDate: wireTimestamp,
    dayOfMonth: z.number().int().min(1).max(31).meta({
        description:
            "Taken from startDate. Clamped to the last day in shorter months.",
    }),
    endDate: wireTimestamp.nullable(),
    lastGeneratedDate: wireTimestamp.nullable().meta({
        description: "The newest occurrence already created as a transaction.",
    }),
    nextOccurrence: wireTimestamp.nullable().meta({
        description:
            "Derived: the next occurrence not yet created, or null once past endDate.",
    }),
});
