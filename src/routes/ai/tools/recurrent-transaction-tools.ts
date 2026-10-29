import { RecurrenceFrequency } from "@generated/prisma/enums";
import { prisma } from "../../../../lib/prisma";
import { NotFoundError } from "../../../errors";
import {
    createRecurrentTransaction,
    deleteRecurrentTransaction,
    listRecurrentTransactions,
    setRecurrentTransactionActive,
    upsertRecurrentTransaction,
} from "../../../controllers/recurrent-transactions/recurrent-transactions";
import {
    recurrentTransactionBodySchema,
    recurrentTransactionCreateSchema,
} from "../../../schemas";
import { parseWith } from "../../helpers";
import { defineTool } from "./define-tool";
import {
    idParameter,
    isoDay,
    requireString,
    resolveAccountId,
    SELECTABLE_CATEGORIES,
    SELECTABLE_METHODS,
    todayIso,
    withoutEmpty,
} from "./tool-helpers";

/**
 * The model speaks DEPOSIT/EXPENSE, as it does for one-off transactions; the
 * rule itself is stored under its RECURRENT_* type.
 */
const RULE_TYPE = {
    DEPOSIT: "RECURRENT_DEPOSIT",
    EXPENSE: "RECURRENT_EXPENSE",
} as const;

function ruleType(type: unknown) {
    return typeof type === "string" && type in RULE_TYPE
        ? RULE_TYPE[type as keyof typeof RULE_TYPE]
        : type;
}

/** `day` in the given (UTC) month, clamped to its last day - the schedule's own rule. */
function onDay(year: number, monthIndex: number, day: number) {
    const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, monthIndex, Math.min(day, lastDay)));
}

/** The first date on or after `from` (YYYY-MM-DD) that falls on `day`. */
function nextOnDay(day: number, from: string) {
    const [year, month, date] = from.split("-").map(Number) as [number, number, number];
    const thisMonth = onDay(year, month - 1, day);

    return isoDay(thisMonth.getUTCDate() >= date ? thisMonth : onDay(year, month, day));
}

/** The fields create and update share, declared once. */
const ruleFields = {
    name: {
        type: "string",
        description: "Short description, e.g. \"Aluguel\" or \"Salário\".",
    },
    type: {
        type: "string",
        enum: Object.keys(RULE_TYPE),
        description: "DEPOSIT for money in, EXPENSE for money out.",
    },
    amount: {
        type: "number",
        description: "Positive amount of each occurrence.",
    },
    frequency: {
        type: "string",
        enum: Object.values(RecurrenceFrequency),
        description: "MONTHLY repeats every month; ANNUALLY once a year, in startDate's month.",
    },
    dayOfMonth: {
        type: "integer",
        description: "Day of the month every occurrence falls on, 1-31; shorter months use their last day.",
    },
    startDate: {
        type: "string",
        description: "First occurrence, in YYYY-MM-DD format, today or later. Must fall on dayOfMonth when both are given.",
    },
    category: {
        type: "string",
        enum: SELECTABLE_CATEGORIES,
    },
    paymentMethod: {
        type: "string",
        enum: SELECTABLE_METHODS,
    },
    accountName: {
        type: "string",
        description: "Exact name of the account the occurrences go in or out of.",
    },
};

export const getRecurrentTransactionsTool = defineTool({
    declaration: {
        name: "get-recurrent-transactions",
        description: "The user's recurrent transactions (rules that repeat monthly or yearly, active and paused) with their next occurrence, plus this month's recurring earnings, expenses and what is still to come. Each rule includes its id, which the other recurrent-transaction tools need.",
        parametersJsonSchema: { type: "object", properties: {} },
    },
    async execute(_args, userId) {
        return listRecurrentTransactions(userId);
    },
});

export const createRecurrentTransactionTool = defineTool({
    declaration: {
        name: "create-recurrent-transaction",
        description: "Create a transaction that repeats on the same day every month or year, such as rent or a salary. Needs a name, type, amount, frequency and the account's name, plus a startDate or a dayOfMonth: with only a dayOfMonth, it starts on the next such day. When not given, the category is OTHER and the payment method PIX. It cannot start in the past.",
        parametersJsonSchema: {
            type: "object",
            properties: ruleFields,
            required: ["name", "type", "amount", "frequency", "accountName"],
        },
    },
    async execute(args, userId) {
        const a = withoutEmpty(args);
        const dayOfMonth = typeof a.dayOfMonth === "number" ? a.dayOfMonth : undefined;

        if (a.startDate === undefined && dayOfMonth === undefined) {
            throw new Error("startDate or dayOfMonth is required");
        }

        const body = parseWith(recurrentTransactionCreateSchema, {
            accountId: await resolveAccountId(requireString(a, "accountName"), userId),
            name: a.name,
            type: ruleType(a.type),
            amount: a.amount,
            category: a.category ?? "OTHER",
            paymentMethod: a.paymentMethod ?? "PIX",
            frequency: a.frequency,
            startDate: a.startDate ?? nextOnDay(dayOfMonth!, todayIso()),
            dayOfMonth,
        });

        return createRecurrentTransaction(body, userId);
    },
});

export const updateRecurrentTransactionTool = defineTool({
    declaration: {
        name: "update-recurrent-transaction",
        description: "Change a recurrent transaction. Applies to future occurrences only: transactions it already created stay as they were. Needs its id (from get-recurrent-transactions) and only the fields that change; everything else is kept. To pause or resume it use set-recurrent-transaction-active.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                id: idParameter("get-recurrent-transactions"),
                ...ruleFields,
            },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const { id: _id, ...changes } = withoutEmpty(args);
        const id = requireString(args, "id");

        const existing = await prisma.recurrentTransaction.findFirst({ where: { id, userId } });
        if (!existing) throw new NotFoundError("Recurrent transaction not found");

        // startDate must fall on the repeat day. A new startDate alone brings
        // its own day (the schema defaults to it); a new day alone moves
        // startDate within its own month, which keeps an annual rule's month.
        // Either way the generation cursor stops it back-filling anything.
        const dayOfMonth =
            typeof changes.dayOfMonth === "number"
                ? changes.dayOfMonth
                : changes.startDate
                  ? undefined
                  : existing.dayOfMonth;

        const startDate =
            changes.startDate ??
            isoDay(
                onDay(
                    existing.startDate.getUTCFullYear(),
                    existing.startDate.getUTCMonth(),
                    dayOfMonth!
                )
            );

        const body = parseWith(recurrentTransactionBodySchema, {
            accountId: changes.accountName
                ? await resolveAccountId(String(changes.accountName), userId)
                : existing.accountId,
            name: changes.name ?? existing.name,
            type: ruleType(changes.type) ?? existing.type,
            amount: changes.amount ?? existing.amount.toString(),
            category: changes.category ?? existing.category,
            paymentMethod: changes.paymentMethod ?? existing.paymentMethod,
            frequency: changes.frequency ?? existing.frequency,
            startDate,
            dayOfMonth,
        });

        const { recurrentTransaction } = await upsertRecurrentTransaction(id, body, userId);
        return recurrentTransaction;
    },
});

export const setRecurrentTransactionActiveTool = defineTool({
    declaration: {
        name: "set-recurrent-transaction-active",
        description: "Pause (active false) or resume (active true) a recurrent transaction. A paused one creates nothing; resuming does not back-fill the occurrences missed while paused. Needs its id (from get-recurrent-transactions).",
        parametersJsonSchema: {
            type: "object",
            properties: {
                id: idParameter("get-recurrent-transactions"),
                active: { type: "boolean" },
            },
            required: ["id", "active"],
        },
    },
    async execute(args, userId) {
        const id = requireString(args, "id");
        if (typeof args.active !== "boolean") throw new Error("active is required");

        return setRecurrentTransactionActive(id, args.active, userId);
    },
});

export const deleteRecurrentTransactionTool = defineTool({
    declaration: {
        name: "delete-recurrent-transaction",
        description: "Permanently delete a recurrent transaction so it stops repeating. Transactions it already created are kept. Needs its id (from get-recurrent-transactions). Irreversible: confirm with the user first, and offer pausing instead if they may want it back.",
        parametersJsonSchema: {
            type: "object",
            properties: { id: idParameter("get-recurrent-transactions") },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const id = requireString(args, "id");

        await deleteRecurrentTransaction(id, userId);

        return { deleted: true, id };
    },
});

export const recurrentTransactionTools = [
    getRecurrentTransactionsTool,
    createRecurrentTransactionTool,
    updateRecurrentTransactionTool,
    setRecurrentTransactionActiveTool,
    deleteRecurrentTransactionTool,
];
