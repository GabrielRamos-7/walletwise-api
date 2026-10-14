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

export const dashboardQuerySchema = z
    .object({
        monthCategoryChart: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        monthLineChart: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        accountId: z.uuid().optional(),
        rangeType: z.enum(["MONTHLY", "DAILY"]).default("MONTHLY"),
        lineRangeStartDate: z.iso.date().optional(),
        lineRangeEndDate: z.iso.date().optional(),
        categoryRangeStartDate: z.iso.date().optional(),
        categoryRangeEndDate: z.iso.date().optional(),
    })
    .refine(
        (query) =>
            Boolean(query.lineRangeStartDate) ===
            Boolean(query.lineRangeEndDate),
        {
            message:
                "lineRangeStartDate and lineRangeEndDate must be provided together",
            path: ["lineRangeEndDate"],
        }
    )
    .refine(
        (query) =>
            !query.lineRangeStartDate ||
            !query.lineRangeEndDate ||
            query.lineRangeStartDate <= query.lineRangeEndDate,
        {
            message: "lineRangeStartDate must not be after lineRangeEndDate",
            path: ["lineRangeStartDate"],
        }
    )
    .refine(
        (query) =>
            Boolean(query.categoryRangeStartDate) ===
            Boolean(query.categoryRangeEndDate),
        {
            message:
                "categoryRangeStartDate and categoryRangeEndDate must be provided together",
            path: ["categoryRangeEndDate"],
        }
    )
    .refine(
        (query) =>
            !query.categoryRangeStartDate ||
            !query.categoryRangeEndDate ||
            query.categoryRangeStartDate <= query.categoryRangeEndDate,
        {
            message:
                "categoryRangeStartDate must not be after categoryRangeEndDate",
            path: ["categoryRangeStartDate"],
        }
    );