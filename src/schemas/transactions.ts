import { date, string, z } from "zod";
import {
    PaymentMethod,
    TransactionCategory,
    TransactionType,
} from "@generated/prisma/enums";
import { persistedFields, positiveMoney, wireDate, wireMoney } from "./common";

/**
 * Enums are built from the Prisma-generated const objects, so adding a value
 * to schema.prisma flows through to validation without a second edit here.
 */
export const transactionTypeSchema = z.enum(TransactionType);
export const transactionCategorySchema = z.enum(TransactionCategory);
export const paymentMethodSchema = z.enum(PaymentMethod);

/**
 * The wire shape: exactly what a client sends, expressed without coercion or
 * transforms so it can be rendered into the OpenAPI document. This is the
 * documentation source of truth - never parse with it directly.
 */
export const transactionWireSchema = z.object({
    accountId: z.uuid("accountId must be a valid uuid"),
    receivingAccountId: z
        .uuid("receivingAccountId must be a valid uuid")
        .nullish()
        .meta({
            description:
                "Required when type is BANK_TRANSFER and forbidden otherwise: the account the money lands in. Must differ from accountId.",
        }),
    name: z.string().trim().min(1, "name is required").max(120),
    type: transactionTypeSchema,
    amount: wireMoney,
    category: transactionCategorySchema,
    paymentMethod: paymentMethodSchema,
    date: wireDate,
    goalId: z
        .uuid("goalId must be a valid uuid")
        .nullish()
        .meta({
            description:
                "Optional: links this transaction to a savings goal as a contribution towards it.",
        }),
});

/**
 * The parsing schema, derived from the wire shape so the field list can only
 * ever be declared once. Only the fields needing coercion are replaced.
 */
export const transactionBodySchema = transactionWireSchema
    .extend({
        amount: positiveMoney,
        date: z.coerce.date(),
        // Resolved to a concrete null so `exactOptionalPropertyTypes` will let it
        // through to Prisma, the same way goalBodySchema handles its optionals.
        goalId: z
            .uuid()
            .nullish()
            .transform((value) => value ?? null),
        receivingAccountId: z
            .uuid()
            .nullish()
            .transform((value) => value ?? null),
    })
    .refine(
        (body) =>
            (body.type === "BANK_TRANSFER") ===
            (body.receivingAccountId !== null),
        {
            message:
                "receivingAccountId is required for BANK_TRANSFER and not allowed otherwise",
            path: ["receivingAccountId"],
        }
    )
    .refine((body) => body.receivingAccountId !== body.accountId, {
        message: "receivingAccountId must differ from accountId",
        path: ["receivingAccountId"],
    });

export type TransactionBody = z.infer<typeof transactionBodySchema>;

/** The persisted shape as it goes over the wire: Decimal serialises to a
 *  string and the DateTime columns to ISO strings. */
export const transactionResponseSchema = transactionWireSchema.extend({
    ...persistedFields,
    amount: z.string().meta({
        description: "DECIMAL(10,2) serialised as a string.",
        examples: ["42.5"],
    }),
    // Response-only: set by the recurrence sync, never by a client.
    recurrentTransactionId: z.uuid().nullable().meta({
        description: "The recurrent transaction rule that generated this row, if any.",
    }),
});

export const transactionQuerySchema = z
    .object({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        financialAccountName: z.string().optional(),
        monthsBack: z.coerce.number().int().min(1).max(12).default(1),
        rangeStartDate: z.iso.date().optional(),
        rangeEndDate: z.iso.date().optional(),
    })
    .refine(
        (query) =>
            Boolean(query.rangeStartDate) === Boolean(query.rangeEndDate),
        {
            message:
                "rangeStartDate and rangeEndDate must be provided together",
            path: ["rangeEndDate"],
        }
    )
    .refine(
        (query) =>
            !query.rangeStartDate ||
            !query.rangeEndDate ||
            query.rangeStartDate <= query.rangeEndDate,
        {
            message: "rangeStartDate must not be after rangeEndDate",
            path: ["rangeStartDate"],
        }
    );

const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const chartQueryShape = {
    accountId: z.uuid().optional(),
    month: monthKey.optional(),
    rangeStartDate: z.iso.date().optional(),
    rangeEndDate: z.iso.date().optional(),
};

type DateRange = {
    rangeStartDate?: string | undefined;
    rangeEndDate?: string | undefined;
};

/** Both ends of an explicit range, in order, or neither. */
const rangeEndsTogether = (query: DateRange) =>
    Boolean(query.rangeStartDate) === Boolean(query.rangeEndDate);
const rangeEndsTogetherError = {
    message: "rangeStartDate and rangeEndDate must be provided together",
    path: ["rangeEndDate"],
};

const rangeInOrder = (query: DateRange) =>
    !query.rangeStartDate ||
    !query.rangeEndDate ||
    query.rangeStartDate <= query.rangeEndDate;
const rangeInOrderError = {
    message: "rangeStartDate must not be after rangeEndDate",
    path: ["rangeStartDate"],
};

/** The first load only; each chart pages through its own endpoint. */
export const dashboardQuerySchema = z.object({
    accountId: z.uuid().optional(),
});

export const lineChartQuerySchema = z
    .object({
        ...chartQueryShape,
        rangeType: z.enum(["MONTHLY", "DAILY"]).default("MONTHLY"),
    })
    .refine(rangeEndsTogether, rangeEndsTogetherError)
    .refine(rangeInOrder, rangeInOrderError);

export const categoryChartQuerySchema = z
    .object(chartQueryShape)
    .refine(rangeEndsTogether, rangeEndsTogetherError)
    .refine(rangeInOrder, rangeInOrderError);

const decimalString = z.string().meta({
    description: "DECIMAL serialised as a string.",
    examples: ["1500.00"],
});

const listedAccountSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    type: z.string(),
    institution: z.string().nullable(),
});

const listedTransactionSchema = z.object({
    id: z.uuid(),
    accountId: z.uuid(),
    name: z.string(),
    type: transactionTypeSchema,
    amount: decimalString,
    category: transactionCategorySchema,
    paymentMethod: paymentMethodSchema,
    date: z.string().meta({ format: "date-time" }),
});

const percentChange = decimalString.nullable().meta({
    description:
        "Change against the previous month, as a ratio. Null unless one month is shown and there is a non-zero baseline.",
    examples: ["0.25"],
});

/** What GET /api/transactions returns. */
export const transactionsPageResponseSchema = z.object({
    accounts: z.array(listedAccountSchema),
    transactions: z.array(
        listedTransactionSchema.extend({
            receivingAccountId: z.uuid().nullable(),
            recurrentTransactionId: z.uuid().nullable(),
        })
    ),
    summary: z.object({
        earnings: decimalString,
        expenses: decimalString,
        total: decimalString,
        earningsChange: percentChange,
        expensesChange: percentChange,
        totalChange: percentChange,
    }),
});

/** What GET /api/dashboard/line-chart returns. */
export const lineChartResponseSchema = z.object({
    chartTransactions: z
        .array(
            z.object({
                month: z.string().meta({
                    format: "date-time",
                    description: "Start of the bucket: a month, or a day when rangeType is DAILY.",
                }),
                income: decimalString,
                expenses: decimalString,
                total: decimalString,
            })
        )
        .meta({ description: "Oldest first. Periods without transactions are absent." }),
});

/** What GET /api/dashboard/category-chart returns. */
export const categoryChartResponseSchema = z.object({
    categories: z.array(
        z.object({
            category: transactionCategorySchema,
            _sum: z.object({ amount: decimalString.nullable() }),
        })
    ),
    percentagePerCategory: z.array(
        z.object({
            categoryName: transactionCategorySchema,
            categoryPercentage: decimalString.meta({
                description: "Share of the period's expenses, from 0 to 1.",
                examples: ["0.4"],
            }),
        })
    ),
});

/** What GET /api/dashboard returns: both charts on their default periods, and more. */
export const dashboardResponseSchema = z.object({
    accounts: z.array(listedAccountSchema.extend({ balance: decimalString })),
    ...lineChartResponseSchema.shape,
    ...categoryChartResponseSchema.shape,
    currentMonthEarnings: decimalString,
    currentMonthExpenses: decimalString,
    pendingRecurrentExpenses: z.number().int().meta({
        description: "Recurrent expenses still to fall due this month.",
    }),
    transactions: z
        .array(listedTransactionSchema)
        .meta({ description: "The 10 most recent." }),
});
