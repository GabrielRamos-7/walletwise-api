import { tool } from "ai";
import { z } from "zod";
import { prisma } from "../../../lib/prisma";
import { today } from "../../../lib/dates";
import { AppError, NotFoundError, ValidationError } from "../../errors";
import { parseWith } from "../helpers";
import {
    accountBodySchema,
    accountTypeSchema,
    calendarEventBodySchema,
    eventColorSchema,
    goalBodySchema,
    goalColorSchema,
    goalIconSchema,
    goalStatusSchema,
    paymentMethodSchema,
    recurrenceFrequencySchema,
    recurrentTransactionBodySchema,
    recurrentTransactionCreateSchema,
    transactionBodySchema,
    transactionCategorySchema,
    transactionQuerySchema,
} from "../../schemas";
import {
    createTransaction,
    deleteTransaction,
    upsertTransaction,
} from "../../controllers/transactions/transactions";
import { getTransactionsQuery } from "../../controllers/transactions/get-transactions-query";
import {
    createAccount,
    deleteAccount,
    listAccounts,
    upsertAccount,
} from "../../controllers/accounts/accounts";
import { createGoal, deleteGoal, upsertGoal } from "../../controllers/goals/goals";
import { getGoalById, getGoals } from "../../controllers/goals/get-goals";
import {
    createRecurrentTransaction,
    deleteRecurrentTransaction,
    getRecurrentTransactionById,
    listRecurrentTransactions,
    setRecurrentTransactionActive,
    upsertRecurrentTransaction,
} from "../../controllers/recurrent-transactions/recurrent-transactions";
import {
    createEvent,
    deleteEvent,
    listEvents,
    upsertEvent,
} from "../../controllers/calendar/events";
import { calendarRange } from "../../controllers/calendar/calendar";

/*
 * The assistant's tools. Each one is a thin adapter over the same controllers
 * the REST routes use, and every write is re-validated with the route's own
 * zod schema, so the model can never put in what a client could not.
 *
 * Tool inputs are shaped for the model rather than for the wire: accounts are
 * named, not ids (as the system prompt promises), amounts are plain numbers,
 * dates are YYYY-MM-DD, and the values the system sets by itself (a goal
 * contribution's category, a transfer's method) are not offered at all.
 */

// ---------------------------------------------------------------------------
// Shared input pieces
// ---------------------------------------------------------------------------

const isoDay = z.iso.date();
const isoMonth = z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "month must be YYYY-MM");
const recordId = (what: string) =>
    z.uuid().describe(`The ${what}'s id, as returned by a get- tool. Never guess it.`);
const amount = z.number().positive();
const accountName = z
    .string()
    .trim()
    .min(1)
    .describe("The account's exact name, as get-accounts lists it.");

/** Categories a person picks. GOALS and BANK_TRANSFER are set by the system. */
const selectableCategory = transactionCategorySchema.exclude(["GOALS", "BANK_TRANSFER"]);
/** GOAL_TRANSFER is reserved for goal contributions. */
const selectablePaymentMethod = paymentMethodSchema.exclude(["GOAL_TRANSFER"]);
const transactionType = z.enum(["DEPOSIT", "EXPENSE", "INVESTMENT", "BANK_TRANSFER"]);

const CATEGORY_HELP =
    "HOUSING (moradia, aluguel, condomínio), HEALTH, FOOD (mercado, restaurante, delivery), ENTERTAINEMENT (lazer, streaming), UTILITY (luz, água, internet, telefone), SALARY, EDUCATION, OTHER.";
const PAYMENT_HELP =
    "PIX, CREDIT_CARD, DEBIT_CARD (débito automático), BANK_TRANSFER (TED/DOC), BOLETO.";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A problem the model can fix by changing its call. */
class ToolInputError extends Error {}

function todayIso() {
    return today().toISOString().slice(0, 10);
}

/**
 * Runs a tool body and turns any failure into an error message written for the
 * model: what was wrong and, where possible, how to fix it. Unexpected errors
 * are logged here and reported vaguely, so no internals reach the reply.
 */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
        return await work();
    } catch (error) {
        if (error instanceof ValidationError) {
            const issues = (error.issues as { path: PropertyKey[]; message: string }[])
                .map((issue) => `${issue.path.map(String).join(".") || "input"}: ${issue.message}`)
                .join("; ");
            throw new Error(`Invalid input - ${issues}`);
        }
        if (error instanceof AppError || error instanceof ToolInputError) {
            throw new Error(error.message);
        }
        console.error("[ai] tool failed", error);
        throw new Error("Unexpected server error. The action was not completed.");
    }
}

/** Names compare case- and space-insensitively; the model may not match casing. */
function sameName(a: string, b: string) {
    return a.trim().toLocaleLowerCase("pt-BR") === b.trim().toLocaleLowerCase("pt-BR");
}

async function resolveAccount(name: string, userId: string) {
    const accounts = await listAccounts(userId);
    const match = accounts.find((account) => sameName(account.name, name));

    if (!match) {
        const names = accounts.map((account) => `"${account.name}"`).join(", ");
        throw new ToolInputError(
            accounts.length
                ? `No account named "${name}". The user's accounts are: ${names}. Ask which one they mean.`
                : `No account named "${name}": the user has no accounts yet. One must be created first (create-account).`
        );
    }
    return match;
}

/** id -> name, so results carry names the model can show instead of ids. */
async function accountNamesById(userId: string) {
    const accounts = await listAccounts(userId);
    return new Map(accounts.map((account) => [account.id, account.name]));
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

/** The full tool set, bound to one signed-in user. */
export function createTools(userId: string) {
    return {
        // ---------------------------------------------------------- transactions

        "get-transactions": tool({
            description:
                "Lists the user's transactions for a period with a summary (earnings, expenses, total). " +
                "By default covers one calendar month; when it covers exactly one month the summary also has the change versus the previous month (fractions, null when there is nothing to compare). " +
                "Use it for any question about spending, income, what was paid, or to find a transaction's id before updating or deleting it. " +
                "Summary rules: expenses include investments; bank transfers count as neither.",
            inputSchema: z.object({
                month: isoMonth
                    .optional()
                    .describe("YYYY-MM. The last month of the period. Defaults to the current month."),
                monthsBack: z
                    .number()
                    .int()
                    .min(1)
                    .max(12)
                    .optional()
                    .describe("How many months to include, ending with `month`. Defaults to 1."),
                rangeStartDate: isoDay
                    .optional()
                    .describe("YYYY-MM-DD. Use with rangeEndDate for an exact date range instead of whole months."),
                rangeEndDate: isoDay.optional().describe("YYYY-MM-DD, inclusive. Required with rangeStartDate."),
                accountName: accountName
                    .optional()
                    .describe("Only this account's transactions. Exact name from get-accounts."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const account = input.accountName
                        ? await resolveAccount(input.accountName, userId)
                        : undefined;

                    const query = parseWith(transactionQuerySchema, {
                        month: input.month ?? todayIso().slice(0, 7),
                        monthsBack: input.monthsBack,
                        rangeStartDate: input.rangeStartDate,
                        rangeEndDate: input.rangeEndDate,
                        financialAccountName: account?.name,
                    });

                    const result = await getTransactionsQuery(query, userId);
                    const names = new Map(result.accounts.map((a) => [a.id, a.name]));

                    return {
                        summary: result.summary,
                        count: result.transactions.length,
                        transactions: result.transactions.map(
                            ({ accountId, receivingAccountId, ...transaction }) => ({
                                ...transaction,
                                accountName: names.get(accountId),
                                receivingAccountName: receivingAccountId
                                    ? names.get(receivingAccountId)
                                    : null,
                            })
                        ),
                    };
                }),
        }),

        "create-transaction": tool({
            description:
                "Records a single transaction and moves the account balance accordingly. " +
                "Types: DEPOSIT (money in), EXPENSE (money out), INVESTMENT (money invested; does not change the balance), BANK_TRANSFER (between two of the user's own accounts; needs receivingAccountName). " +
                "Not for goal contributions (use contribute-to-goal) nor repeating bills or salaries (use create-recurrent-transaction). " +
                "Ask for the amount, account and type if the user did not give them.",
            inputSchema: z.object({
                name: z
                    .string()
                    .trim()
                    .min(1)
                    .max(120)
                    .describe('Short description, e.g. "Almoço", "Salário", "Conta de luz".'),
                type: transactionType,
                amount: amount.describe("Amount in reais, always positive. The type gives the direction."),
                accountName: accountName.describe(
                    "The account the money comes from (or arrives in, for a DEPOSIT). Exact name from get-accounts."
                ),
                receivingAccountName: accountName
                    .optional()
                    .describe("Only for BANK_TRANSFER: the account the money lands in. Must differ from accountName."),
                category: selectableCategory
                    .optional()
                    .describe(`Defaults to OTHER. Ignored for BANK_TRANSFER. ${CATEGORY_HELP}`),
                paymentMethod: selectablePaymentMethod
                    .optional()
                    .describe(`Defaults to PIX. Ignored for BANK_TRANSFER. ${PAYMENT_HELP}`),
                date: isoDay.optional().describe("YYYY-MM-DD. Defaults to today."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const account = await resolveAccount(input.accountName, userId);
                    const isTransfer = input.type === "BANK_TRANSFER";

                    if (isTransfer && !input.receivingAccountName) {
                        throw new ToolInputError(
                            "A BANK_TRANSFER needs receivingAccountName: ask which account receives the money."
                        );
                    }
                    const receiving =
                        isTransfer && input.receivingAccountName
                            ? await resolveAccount(input.receivingAccountName, userId)
                            : null;

                    const body = parseWith(transactionBodySchema, {
                        accountId: account.id,
                        receivingAccountId: receiving?.id ?? null,
                        name: input.name,
                        type: input.type,
                        amount: input.amount,
                        category: isTransfer ? "BANK_TRANSFER" : (input.category ?? "OTHER"),
                        paymentMethod: isTransfer
                            ? "BANK_TRANSFER"
                            : (input.paymentMethod ?? "PIX"),
                        date: input.date ?? todayIso(),
                    });

                    const transaction = await createTransaction(body, userId);

                    return {
                        created: true,
                        transaction: {
                            ...transaction,
                            accountName: account.name,
                            receivingAccountName: receiving?.name ?? null,
                        },
                    };
                }),
        }),

        "update-transaction": tool({
            description:
                "Changes an existing transaction. Send only the fields that change; the rest are kept. Balances are re-adjusted automatically. " +
                "Get the id from get-transactions first. If the change was not described precisely, confirm it with the user before calling.",
            inputSchema: z.object({
                id: recordId("transaction"),
                name: z.string().trim().min(1).max(120).optional(),
                type: transactionType.optional(),
                amount: amount.optional().describe("New amount in reais, positive."),
                accountName: accountName.optional(),
                receivingAccountName: accountName
                    .optional()
                    .describe("Required when changing the type to BANK_TRANSFER."),
                category: selectableCategory.optional().describe(CATEGORY_HELP),
                paymentMethod: selectablePaymentMethod.optional().describe(PAYMENT_HELP),
                date: isoDay.optional().describe("YYYY-MM-DD."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const existing = await prisma.transaction.findFirst({
                        where: { id: input.id, userId },
                    });
                    if (!existing) throw new NotFoundError("Transaction not found");

                    const account = input.accountName
                        ? await resolveAccount(input.accountName, userId)
                        : null;
                    const receiving = input.receivingAccountName
                        ? await resolveAccount(input.receivingAccountName, userId)
                        : null;

                    const type = input.type ?? existing.type;
                    const isTransfer = type === "BANK_TRANSFER";
                    const wasTransfer = existing.type === "BANK_TRANSFER";

                    if (isTransfer && !receiving && !existing.receivingAccountId) {
                        throw new ToolInputError(
                            "Changing to BANK_TRANSFER needs receivingAccountName: ask which account receives the money."
                        );
                    }

                    // A transfer's category and method are fixed; leaving one
                    // falls back to the everyday defaults unless new ones came.
                    const category = isTransfer
                        ? "BANK_TRANSFER"
                        : (input.category ?? (wasTransfer ? "OTHER" : existing.category));
                    const paymentMethod = isTransfer
                        ? "BANK_TRANSFER"
                        : (input.paymentMethod ?? (wasTransfer ? "PIX" : existing.paymentMethod));

                    const body = parseWith(transactionBodySchema, {
                        accountId: account?.id ?? existing.accountId,
                        receivingAccountId: isTransfer
                            ? (receiving?.id ?? existing.receivingAccountId)
                            : null,
                        name: input.name ?? existing.name,
                        type,
                        amount: input.amount ?? existing.amount.toString(),
                        category,
                        paymentMethod,
                        date: input.date ?? existing.date,
                        goalId: existing.goalId,
                    });

                    const { transaction } = await upsertTransaction(input.id, body, userId);
                    const names = await accountNamesById(userId);

                    return {
                        updated: true,
                        transaction: {
                            ...transaction,
                            accountName: names.get(transaction.accountId),
                            receivingAccountName: transaction.receivingAccountId
                                ? names.get(transaction.receivingAccountId)
                                : null,
                        },
                    };
                }),
        }),

        "delete-transaction": tool({
            description:
                "Permanently deletes one transaction and reverses its effect on the account balance. " +
                "Get the id from get-transactions. Always state what will be deleted and wait for the user's yes before calling.",
            inputSchema: z.object({ id: recordId("transaction") }),
            execute: ({ id }) =>
                guarded(async () => {
                    const existing = await prisma.transaction.findFirst({
                        where: { id, userId },
                        select: { name: true, amount: true, date: true, type: true },
                    });
                    if (!existing) throw new NotFoundError("Transaction not found");

                    await deleteTransaction(id, userId);

                    return { deleted: true, transaction: existing };
                }),
        }),

        // ------------------------------------------------ recurrent transactions

        "get-recurrent-transactions": tool({
            description:
                "Lists every recurrent transaction rule (salaries, rent, subscriptions; active and paused) and the current month's picture: " +
                "summary (earnings, expenses, total, upcomingExpenses, futureTotal), expenses by category, and each occurrence this month with whether it has already been created. " +
                "Use for upcoming payments, fixed costs, subscriptions, or to find a rule's id. A rule's nextOccurrence is null when paused or ended.",
            inputSchema: z.object({}),
            execute: () =>
                guarded(async () => {
                    const [result, names] = await Promise.all([
                        listRecurrentTransactions(userId),
                        accountNamesById(userId),
                    ]);

                    return {
                        ...result,
                        recurrentTransactions: result.recurrentTransactions.map(
                            ({ accountId, lastGeneratedDate, ...rule }) => ({
                                ...rule,
                                accountName: names.get(accountId),
                            })
                        ),
                    };
                }),
        }),

        "create-recurrent-transaction": tool({
            description:
                "Creates a rule that records the same deposit or expense automatically every month or every year (salary, rent, subscriptions, bills). " +
                "Occurrences become real transactions on their dates. startDate cannot be in the past. " +
                "Ask for the amount, account, type and frequency if the user did not give them.",
            inputSchema: z.object({
                name: z.string().trim().min(1).max(120).describe('e.g. "Aluguel", "Netflix", "Salário".'),
                type: z.enum(["DEPOSIT", "EXPENSE"]).describe("DEPOSIT for money in, EXPENSE for money out."),
                amount: amount.describe("Amount of each occurrence in reais, positive."),
                accountName,
                frequency: recurrenceFrequencySchema.describe("MONTHLY or ANNUALLY."),
                category: selectableCategory.optional().describe(`Defaults to OTHER. ${CATEGORY_HELP}`),
                paymentMethod: selectablePaymentMethod.optional().describe(`Defaults to PIX. ${PAYMENT_HELP}`),
                startDate: isoDay
                    .optional()
                    .describe(
                        "YYYY-MM-DD, the first occurrence; today or later. Defaults to today. For ANNUALLY its month is the month it repeats in."
                    ),
                dayOfMonth: z
                    .number()
                    .int()
                    .min(1)
                    .max(31)
                    .optional()
                    .describe(
                        "Day each occurrence falls on, clamped to shorter months' last day. Defaults to startDate's day; only send it when that day does not exist in startDate's month (e.g. day 31 starting in November, with startDate on the 30th)."
                    ),
            }),
            execute: (input) =>
                guarded(async () => {
                    const account = await resolveAccount(input.accountName, userId);

                    const body = parseWith(recurrentTransactionCreateSchema, {
                        accountId: account.id,
                        name: input.name,
                        type: input.type === "DEPOSIT" ? "RECURRENT_DEPOSIT" : "RECURRENT_EXPENSE",
                        amount: input.amount,
                        category: input.category ?? "OTHER",
                        paymentMethod: input.paymentMethod ?? "PIX",
                        frequency: input.frequency,
                        startDate: input.startDate ?? todayIso(),
                        dayOfMonth: input.dayOfMonth,
                    });

                    const rule = await createRecurrentTransaction(body, userId);

                    return { created: true, recurrentTransaction: { ...rule, accountName: account.name } };
                }),
        }),

        "update-recurrent-transaction": tool({
            description:
                "Changes a recurrent transaction rule. Send only the fields that change. Applies to future occurrences only: transactions already created stay as they were. " +
                "To pause or resume use set-recurrent-transaction-active instead. Get the id from get-recurrent-transactions.",
            inputSchema: z.object({
                id: recordId("recurrent transaction"),
                name: z.string().trim().min(1).max(120).optional(),
                type: z.enum(["DEPOSIT", "EXPENSE"]).optional(),
                amount: amount.optional(),
                accountName: accountName.optional(),
                frequency: recurrenceFrequencySchema.optional(),
                category: selectableCategory.optional().describe(CATEGORY_HELP),
                paymentMethod: selectablePaymentMethod.optional().describe(PAYMENT_HELP),
                startDate: isoDay.optional().describe("YYYY-MM-DD."),
                dayOfMonth: z
                    .number()
                    .int()
                    .min(1)
                    .max(31)
                    .optional()
                    .describe("New day of the month each occurrence falls on."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const existing = await getRecurrentTransactionById(input.id, userId);
                    const account = input.accountName
                        ? await resolveAccount(input.accountName, userId)
                        : null;

                    // A moved startDate without a day re-derives the day from it,
                    // rather than clashing with the old one.
                    const dayOfMonth =
                        input.dayOfMonth ?? (input.startDate ? undefined : existing.dayOfMonth);

                    const body = parseWith(recurrentTransactionBodySchema, {
                        accountId: account?.id ?? existing.accountId,
                        name: input.name ?? existing.name,
                        type: input.type
                            ? input.type === "DEPOSIT"
                                ? "RECURRENT_DEPOSIT"
                                : "RECURRENT_EXPENSE"
                            : existing.type,
                        amount: input.amount ?? existing.amount.toString(),
                        category: input.category ?? existing.category,
                        paymentMethod: input.paymentMethod ?? existing.paymentMethod,
                        frequency: input.frequency ?? existing.frequency,
                        startDate: input.startDate ?? existing.startDate,
                        dayOfMonth,
                    });

                    const { recurrentTransaction } = await upsertRecurrentTransaction(
                        input.id,
                        body,
                        userId
                    );
                    const names = await accountNamesById(userId);

                    return {
                        updated: true,
                        recurrentTransaction: {
                            ...recurrentTransaction,
                            accountName: names.get(recurrentTransaction.accountId),
                        },
                    };
                }),
        }),

        "set-recurrent-transaction-active": tool({
            description:
                "Pauses (active: false) or resumes (active: true) a recurrent transaction. A paused rule creates nothing; resuming does not back-fill the occurrences missed while paused. " +
                "Get the id from get-recurrent-transactions.",
            inputSchema: z.object({
                id: recordId("recurrent transaction"),
                active: z.boolean().describe("false to pause, true to resume."),
            }),
            execute: ({ id, active }) =>
                guarded(async () => ({
                    updated: true,
                    recurrentTransaction: await setRecurrentTransactionActive(id, active, userId),
                })),
        }),

        "delete-recurrent-transaction": tool({
            description:
                "Deletes a recurrent transaction rule so it stops creating transactions. Transactions it already created are kept, with their effect on balances. " +
                "Get the id from get-recurrent-transactions. Always state what will be deleted and wait for the user's yes before calling.",
            inputSchema: z.object({ id: recordId("recurrent transaction") }),
            execute: ({ id }) =>
                guarded(async () => {
                    const existing = await getRecurrentTransactionById(id, userId);
                    await deleteRecurrentTransaction(id, userId);

                    return {
                        deleted: true,
                        recurrentTransaction: { name: existing.name, amount: existing.amount },
                    };
                }),
        }),

        // -------------------------------------------------------------- accounts

        "get-accounts": tool({
            description:
                "Lists the user's financial accounts (bank accounts, credit cards, cash, investments) with their current balances. " +
                "Use for any balance question, and to learn the exact account names other tools need.",
            inputSchema: z.object({}),
            execute: () =>
                guarded(async () => {
                    const accounts = await listAccounts(userId);

                    return {
                        accounts: accounts.map(({ name, type, institution, balance }) => ({
                            name,
                            type,
                            institution,
                            balance,
                        })),
                    };
                }),
        }),

        "create-account": tool({
            description:
                "Creates a financial account. Account names must be unique. The opening balance defaults to zero.",
            inputSchema: z.object({
                name: z.string().trim().min(1).max(120).describe('e.g. "Nubank", "Carteira", "Itaú Poupança".'),
                type: accountTypeSchema.describe(
                    "CHECKING (conta corrente), SAVINGS (poupança), CREDIT_CARD, INVESTMENT, CASH (dinheiro), OTHER."
                ),
                institution: z.string().trim().max(120).optional().describe("Bank or institution, e.g. \"Nubank\"."),
                balance: z.number().optional().describe("Opening balance in reais. Defaults to 0."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const accounts = await listAccounts(userId);
                    if (accounts.some((account) => sameName(account.name, input.name))) {
                        throw new ToolInputError(
                            `An account named "${input.name}" already exists. Ask the user for a different name.`
                        );
                    }

                    const body = parseWith(accountBodySchema, input);
                    const { userId: _, ...account } = await createAccount(body, userId);

                    return { created: true, account };
                }),
        }),

        "update-account": tool({
            description:
                "Renames an account or changes its type, institution or balance. Send only what changes. " +
                "Only set balance when the user explicitly asks to correct it; spending and income are recorded as transactions, never as balance edits.",
            inputSchema: z.object({
                accountName: accountName.describe("The account's current exact name."),
                newName: z.string().trim().min(1).max(120).optional(),
                type: accountTypeSchema.optional(),
                institution: z.string().trim().max(120).nullable().optional().describe("null clears it."),
                balance: z.number().optional().describe("Corrected balance in reais."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const existing = await resolveAccount(input.accountName, userId);

                    if (input.newName && !sameName(input.newName, existing.name)) {
                        const accounts = await listAccounts(userId);
                        if (accounts.some((account) => sameName(account.name, input.newName!))) {
                            throw new ToolInputError(`An account named "${input.newName}" already exists.`);
                        }
                    }

                    const body = parseWith(accountBodySchema, {
                        name: input.newName ?? existing.name,
                        type: input.type ?? existing.type,
                        institution:
                            input.institution === undefined ? existing.institution : input.institution,
                        balance: input.balance ?? existing.balance.toString(),
                    });

                    const { account } = await upsertAccount(existing.id, body, userId);
                    const { userId: _, ...rest } = account;

                    return { updated: true, account: rest };
                }),
        }),

        "delete-account": tool({
            description:
                "Permanently deletes an account TOGETHER WITH ALL of its transactions and recurrent transactions. " +
                "Always warn the user of exactly that and wait for an explicit yes before calling.",
            inputSchema: z.object({ accountName: accountName.describe("The exact name of the account to delete.") }),
            execute: ({ accountName: name }) =>
                guarded(async () => {
                    const account = await resolveAccount(name, userId);
                    await deleteAccount(account.id, userId);

                    return { deleted: true, account: { name: account.name } };
                }),
        }),

        // ----------------------------------------------------------------- goals

        "get-goals": tool({
            description:
                "Lists the user's savings goals with progress: targetAmount, currentAmount (initial amount plus every contribution), deadline, timeLeft, " +
                "and the schedule (requiredMonthlyContribution / requiredWeeklyContribution still needed to hit the deadline, plannedMonthlyContribution, expectedContributionToDate). Schedule fields are null when there is no deadline. " +
                "Use for any goal question and to find a goal's id.",
            inputSchema: z.object({
                status: goalStatusSchema
                    .optional()
                    .describe("Only goals with this status: ACTIVE, COMPLETED or CANCELLED. Omit for all."),
            }),
            execute: ({ status }) =>
                guarded(async () => {
                    const goals = await getGoals(userId);

                    return {
                        goals: goals
                            .filter((goal) => !status || goal.status === status)
                            .map(({ userId: _, ...goal }) => goal),
                    };
                }),
        }),

        "get-goal-details": tool({
            description:
                "One goal in full: everything get-goals returns plus remainingAmount, completionPercentage (can pass 100) and every contribution, newest first.",
            inputSchema: z.object({ id: recordId("goal") }),
            execute: ({ id }) =>
                guarded(async () => {
                    const [{ userId: _, contributions, ...goal }, names] = await Promise.all([
                        getGoalById(id, userId),
                        accountNamesById(userId),
                    ]);

                    return {
                        ...goal,
                        contributions: contributions.map(({ accountId, ...entry }) => ({
                            ...entry,
                            accountName: names.get(accountId),
                        })),
                    };
                }),
        }),

        "create-goal": tool({
            description:
                "Creates a savings goal. Needs a name and a target amount; ask for them if missing. A deadline is optional but enables the monthly contribution plan.",
            inputSchema: z.object({
                name: z.string().trim().min(1).max(120).describe('e.g. "Reserva de emergência", "Viagem".'),
                targetAmount: amount.describe("The amount to reach, in reais."),
                initialAmount: z
                    .number()
                    .min(0)
                    .optional()
                    .describe("What the user already has saved towards it. Defaults to 0."),
                deadline: isoDay.optional().describe("YYYY-MM-DD target date."),
                description: z.string().trim().max(280).optional(),
                icon: goalIconSchema
                    .optional()
                    .describe("shield (reserva), plane (viagem), laptop, home, book (estudos), car, box. Pick the closest; defaults to home."),
                color: goalColorSchema.optional().describe("Color slot c1-c8. Defaults to c1."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const body = parseWith(goalBodySchema, input);
                    const { userId: _, ...goal } = await createGoal(body, userId);

                    return { created: true, goal };
                }),
        }),

        "update-goal": tool({
            description:
                "Changes a goal: name, target, deadline, description, icon, color, or status (mark it COMPLETED or CANCELLED, or reactivate it with ACTIVE). Send only what changes. " +
                "Not for adding money to it: use contribute-to-goal. Get the id from get-goals.",
            inputSchema: z.object({
                id: recordId("goal"),
                name: z.string().trim().min(1).max(120).optional(),
                targetAmount: amount.optional(),
                initialAmount: z.number().min(0).optional().describe("Corrects the opening amount the goal started with."),
                deadline: isoDay.nullable().optional().describe("YYYY-MM-DD, or null to remove the deadline."),
                description: z.string().trim().max(280).nullable().optional(),
                icon: goalIconSchema.optional(),
                color: goalColorSchema.optional(),
                status: goalStatusSchema.optional(),
            }),
            execute: (input) =>
                guarded(async () => {
                    const existing = await prisma.goal.findFirst({ where: { id: input.id, userId } });
                    if (!existing) throw new NotFoundError("Goal not found");

                    const body = parseWith(goalBodySchema, {
                        name: input.name ?? existing.name,
                        description:
                            input.description === undefined ? existing.description : input.description,
                        icon: input.icon ?? existing.icon,
                        color: input.color ?? existing.color,
                        targetAmount: input.targetAmount ?? existing.targetAmount.toString(),
                        initialAmount: input.initialAmount ?? existing.initialAmount.toString(),
                        deadline: input.deadline === undefined ? existing.deadline : input.deadline,
                        status: input.status ?? existing.status,
                    });

                    const { goal } = await upsertGoal(input.id, body, userId);
                    const { userId: _, ...rest } = goal;

                    return { updated: true, goal: rest };
                }),
        }),

        "delete-goal": tool({
            description:
                "Permanently deletes a goal. Its contribution transactions are kept (and so is their effect on balances); they are just no longer linked to a goal. " +
                "Always state what will be deleted and wait for the user's yes before calling.",
            inputSchema: z.object({ id: recordId("goal") }),
            execute: ({ id }) =>
                guarded(async () => {
                    const existing = await prisma.goal.findFirst({
                        where: { id, userId },
                        select: { name: true },
                    });
                    if (!existing) throw new NotFoundError("Goal not found");

                    await deleteGoal(id, userId);

                    return { deleted: true, goal: existing };
                }),
        }),

        "contribute-to-goal": tool({
            description:
                "Sets money aside for a goal: records it as an expense from the chosen account (its balance goes down) linked to the goal, which raises the goal's currentAmount. " +
                "Ask which account the money comes from if the user did not say. Get the goal id from get-goals.",
            inputSchema: z.object({
                goalId: recordId("goal"),
                amount: amount.describe("Amount set aside, in reais."),
                accountName: accountName.describe("The account the money leaves. Exact name from get-accounts."),
                date: isoDay.optional().describe("YYYY-MM-DD. Defaults to today."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const goal = await prisma.goal.findFirst({
                        where: { id: input.goalId, userId },
                        select: { id: true, name: true, status: true },
                    });
                    if (!goal) throw new NotFoundError("Goal not found");
                    if (goal.status !== "ACTIVE") {
                        throw new ToolInputError(
                            `The goal "${goal.name}" is not active. Ask the user whether to reactivate it first (update-goal with status ACTIVE).`
                        );
                    }

                    const account = await resolveAccount(input.accountName, userId);

                    // Same shape the Metas screen sends for a contribution.
                    const body = parseWith(transactionBodySchema, {
                        accountId: account.id,
                        goalId: goal.id,
                        name: `Aporte · ${goal.name}`,
                        type: "EXPENSE",
                        amount: input.amount,
                        category: "GOALS",
                        paymentMethod: "GOAL_TRANSFER",
                        date: input.date ?? todayIso(),
                    });

                    const transaction = await createTransaction(body, userId);
                    const { userId: _, ...updatedGoal } = await getGoalById(goal.id, userId);

                    return {
                        contributed: true,
                        contribution: { ...transaction, accountName: account.name },
                        goal: {
                            name: updatedGoal.name,
                            currentAmount: updatedGoal.currentAmount,
                            targetAmount: updatedGoal.targetAmount,
                            remainingAmount: updatedGoal.remainingAmount,
                            completionPercentage: updatedGoal.completionPercentage,
                        },
                    };
                }),
        }),

        // -------------------------------------------------------------- calendar

        "get-calendar-events": tool({
            description:
                "Lists the user's calendar events (personal reminders and date ranges such as trips or due dates; not transactions). " +
                "Each has a title, startDate and endDate (inclusive). Use to answer about the agenda or to find an event's id.",
            inputSchema: z.object({
                month: isoMonth
                    .optional()
                    .describe("YYYY-MM. Only events overlapping this month. Omit for every event."),
            }),
            execute: ({ month }) =>
                guarded(async () => {
                    const events = await listEvents(userId);
                    const range = month ? calendarRange(month) : null;

                    return {
                        events: events
                            .filter(
                                (event) =>
                                    !range ||
                                    (event.startDate < range.nextMonthStart &&
                                        event.endDate >= range.monthStart)
                            )
                            .map(({ userId: _, createdAt, updatedAt, ...event }) => event),
                    };
                }),
        }),

        "create-calendar-event": tool({
            description: "Adds an event to the user's calendar, for one day or a range of days.",
            inputSchema: z.object({
                title: z.string().trim().min(1).max(120),
                startDate: isoDay.describe("YYYY-MM-DD, first day."),
                endDate: isoDay.optional().describe("YYYY-MM-DD, last day (inclusive). Defaults to startDate."),
                color: eventColorSchema.optional().describe("Palette token. Defaults to c5."),
            }),
            execute: (input) =>
                guarded(async () => {
                    const body = parseWith(calendarEventBodySchema, {
                        title: input.title,
                        startDate: input.startDate,
                        endDate: input.endDate ?? input.startDate,
                        color: input.color ?? "c5",
                    });
                    const { userId: _, ...event } = await createEvent(body, userId);

                    return { created: true, event };
                }),
        }),

        "update-calendar-event": tool({
            description:
                "Changes a calendar event's title, dates or color. Send only what changes. Get the id from get-calendar-events.",
            inputSchema: z.object({
                id: recordId("calendar event"),
                title: z.string().trim().min(1).max(120).optional(),
                startDate: isoDay.optional().describe("YYYY-MM-DD."),
                endDate: isoDay.optional().describe("YYYY-MM-DD, inclusive."),
                color: eventColorSchema.optional(),
            }),
            execute: (input) =>
                guarded(async () => {
                    const existing = await prisma.calendarEvent.findFirst({
                        where: { id: input.id, userId },
                    });
                    if (!existing) throw new NotFoundError("Event not found");

                    const body = parseWith(calendarEventBodySchema, {
                        title: input.title ?? existing.title,
                        startDate: input.startDate ?? existing.startTime,
                        endDate: input.endDate ?? existing.endTime,
                        color: input.color ?? existing.color,
                    });
                    const { event } = await upsertEvent(input.id, body, userId);
                    const { userId: _, ...rest } = event;

                    return { updated: true, event: rest };
                }),
        }),

        "delete-calendar-event": tool({
            description:
                "Permanently deletes a calendar event. State what will be deleted and wait for the user's yes before calling.",
            inputSchema: z.object({ id: recordId("calendar event") }),
            execute: ({ id }) =>
                guarded(async () => {
                    const existing = await prisma.calendarEvent.findFirst({
                        where: { id, userId },
                        select: { title: true, startTime: true, endTime: true },
                    });
                    if (!existing) throw new NotFoundError("Event not found");

                    await deleteEvent(id, userId);

                    return { deleted: true, event: existing };
                }),
        }),
    };
}
