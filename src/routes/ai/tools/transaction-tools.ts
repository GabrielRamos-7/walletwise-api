import type { TransactionType } from "@generated/prisma/enums";
import { prisma } from "../../../../lib/prisma";
import { NotFoundError } from "../../../errors";
import { getTransactionsQuery } from "../../../controllers/transactions/get-transactions-query";
import {
    createTransaction,
    deleteTransaction,
    upsertTransaction,
} from "../../../controllers/transactions/transactions";
import { transactionBodySchema, transactionQuerySchema } from "../../../schemas/transactions";
import { parseWith } from "../../helpers";
import { defineTool } from "./define-tool";
import {
    currentMonth,
    idParameter,
    isoDay,
    requireString,
    resolveAccountId,
    SELECTABLE_CATEGORIES,
    SELECTABLE_METHODS,
    todayIso,
    withoutEmpty,
} from "./tool-helpers";

/** The RECURRENT_* types belong to recurrence rules (recurrent-transaction-tools.ts). */
const TYPES = ["DEPOSIT", "EXPENSE", "INVESTMENT", "BANK_TRANSFER"] satisfies TransactionType[];

/** The fields create and update share, declared once. */
const transactionFields = {
    name: {
        type: "string",
        description: "Short description of the transaction, e.g. \"Mercado\".",
    },
    type: {
        type: "string",
        enum: TYPES,
        description: "DEPOSIT is money in, EXPENSE money out, INVESTMENT an investment, BANK_TRANSFER a move between two of the user's own accounts.",
    },
    amount: {
        type: "number",
        description: "Always a positive amount in the account's currency; the type gives it a direction.",
    },
    category: {
        type: "string",
        enum: SELECTABLE_CATEGORIES,
        description: "Ignored for a BANK_TRANSFER.",
    },
    paymentMethod: {
        type: "string",
        enum: SELECTABLE_METHODS,
    },
    date: {
        type: "string",
        description: "Date in YYYY-MM-DD format.",
    },
    accountName: {
        type: "string",
        description: "Exact name of the user's financial account. For a BANK_TRANSFER this is the account the money leaves.",
    },
    receivingAccountName: {
        type: "string",
        description: "Only for a BANK_TRANSFER: exact name of the account the money lands in. Must differ from accountName.",
    },
};

export const getTransactionsTool = defineTool({
    declaration: {
        name: "get-transactions",
        description: "Get transactions, gains and expenses for a user for the current month, last months to the current moment or within a specific date range. The user may also specify a financial account to get transactions for. Each transaction includes its id, which the update and delete tools need.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                month: {
                    type: "string",
                    description: "Optional requested month in YYYY-MM format. If not specified, defaults to the current month.",
                },
                financialAccountName: {
                    type: "string",
                    description: "Optional exact name of the financial account the user wishes to see.",
                },
                monthsBack: {
                    type: "integer",
                    description: "The amount of months back, counting up to the requested month, the user wishes to see. If not specified, defaults to 1.",
                },
                rangeStartDate: {
                    type: "string",
                    description: "Start of a date range in YYYY-MM-DD format. Must be sent together with rangeEndDate.",
                },
                rangeEndDate: {
                    type: "string",
                    description: "End of a date range in YYYY-MM-DD format. Must be sent together with rangeStartDate.",
                },
            },
        },
    },
    async execute(args, userId) {
        const query = parseWith(transactionQuerySchema, {
            month: currentMonth(),
            ...withoutEmpty(args),
        });

        return getTransactionsQuery(query, userId);
    },
});

export const createTransactionTool = defineTool({
    declaration: {
        name: "create-transaction",
        description: "Create a transaction on one of the user's accounts. Needs a name, type, amount and the account's name; ask the user for anything missing rather than guessing. When not given, the date is today, the category OTHER and the payment method PIX.",
        parametersJsonSchema: {
            type: "object",
            properties: transactionFields,
            required: ["name", "type", "amount", "accountName"],
        },
    },
    async execute(args, userId) {
        const a = withoutEmpty(args);
        const isTransfer = a.type === "BANK_TRANSFER";

        const accountId = await resolveAccountId(requireString(a, "accountName"), userId);
        const receivingAccountId = isTransfer
            ? await resolveAccountId(
                  requireString(a, "receivingAccountName"),
                  userId,
                  "receivingAccountName"
              )
            : null;

        const body = parseWith(transactionBodySchema, {
            accountId,
            receivingAccountId,
            name: a.name,
            type: a.type,
            amount: a.amount,
            category: isTransfer ? "BANK_TRANSFER" : (a.category ?? "OTHER"),
            paymentMethod: a.paymentMethod ?? (isTransfer ? "BANK_TRANSFER" : "PIX"),
            date: a.date ?? todayIso(),
        });

        return createTransaction(body, userId);
    },
});

export const updateTransactionTool = defineTool({
    declaration: {
        name: "update-transaction",
        description: "Change an existing transaction. Needs its id (from get-transactions) and only the fields that change; everything else is kept.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                id: idParameter("get-transactions"),
                ...transactionFields,
            },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const { id: _id, ...changes } = withoutEmpty(args);
        const id = requireString(args, "id");

        const existing = await prisma.transaction.findFirst({ where: { id, userId } });
        if (!existing) throw new NotFoundError("Transaction not found");

        const type = changes.type ?? existing.type;
        const isTransfer = type === "BANK_TRANSFER";

        const accountId = changes.accountName
            ? await resolveAccountId(String(changes.accountName), userId)
            : existing.accountId;

        const receivingAccountId = !isTransfer
            ? null
            : changes.receivingAccountName
              ? await resolveAccountId(
                    String(changes.receivingAccountName),
                    userId,
                    "receivingAccountName"
                )
              : existing.receivingAccountId;

        // upsertTransaction replaces the row wholesale, so everything not
        // being changed is carried over from the existing one - including the
        // goal link, which would otherwise be silently dropped.
        const body = parseWith(transactionBodySchema, {
            accountId,
            receivingAccountId,
            name: changes.name ?? existing.name,
            type,
            amount: changes.amount ?? existing.amount.toString(),
            category: isTransfer
                ? "BANK_TRANSFER"
                : (changes.category ??
                  (existing.category === "BANK_TRANSFER" ? "OTHER" : existing.category)),
            paymentMethod: changes.paymentMethod ?? existing.paymentMethod,
            date: changes.date ?? isoDay(existing.date),
            goalId: existing.goalId,
        });

        const { transaction } = await upsertTransaction(id, body, userId);
        return transaction;
    },
});

export const deleteTransactionTool = defineTool({
    declaration: {
        name: "delete-transaction",
        description: "Permanently delete a transaction and undo its effect on the account balance. Needs its id (from get-transactions). Irreversible: confirm with the user first.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                id: idParameter("get-transactions"),
            },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const id = requireString(args, "id");

        await deleteTransaction(id, userId);

        return { deleted: true, id };
    },
});

export const transactionTools = [
    getTransactionsTool,
    createTransactionTool,
    updateTransactionTool,
    deleteTransactionTool,
];
