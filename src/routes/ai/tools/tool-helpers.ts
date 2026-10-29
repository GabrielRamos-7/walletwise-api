import { PaymentMethod, TransactionCategory } from "@generated/prisma/enums";
import { listAccounts } from "../../../controllers/accounts/accounts";
import type { ToolArgs } from "./define-tool";

/**
 * The categories and methods a user can pick by hand, mirroring the forms'
 * own lists: GOALS, BANK_TRANSFER (as a category) and GOAL_TRANSFER are set
 * by the system from a transaction's shape, never hand-entered.
 */
export const SELECTABLE_CATEGORIES = Object.values(TransactionCategory).filter(
    (category) => category !== "GOALS" && category !== "BANK_TRANSFER"
);
export const SELECTABLE_METHODS = Object.values(PaymentMethod).filter(
    (method) => method !== "GOAL_TRANSFER"
);

/** The `id` parameter every update and delete tool takes. */
export function idParameter(getTool: string) {
    return {
        type: "string",
        description: `Id of the record, as returned by ${getTool}.`,
    };
}

/** A stored UTC-midnight date as YYYY-MM-DD, for carrying it into a body. */
export function isoDay(date: Date) {
    return date.toISOString().slice(0, 10);
}

/** The model sends null or "" for parameters it skips; schemas want them absent. */
export function withoutEmpty(args: ToolArgs): ToolArgs {
    return Object.fromEntries(
        Object.entries(args).filter(([, value]) => value !== null && value !== "")
    );
}

/** Today as YYYY-MM-DD, for tools whose date the model may omit. */
export function todayIso() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${now.getFullYear()}-${month}-${day}`;
}

/** The current month as YYYY-MM. */
export function currentMonth() {
    return todayIso().slice(0, 7);
}

/** A required string argument, or an error naming the missing field. */
export function requireString(args: ToolArgs, field: string): string {
    const value = args[field];
    if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`${field} is required`);
    }
    return value;
}

/**
 * Resolves an account the user named to its id, through the same
 * `listAccounts` the accounts route uses - so it only ever sees their own.
 * The error lists what does exist, which is what lets the model recover by
 * asking the user rather than guessing.
 */
export async function resolveAccountId(
    name: string,
    userId: string,
    field = "accountName"
): Promise<string> {
    const wanted = name.trim().toLowerCase();
    const accounts = await listAccounts(userId);
    const matches = accounts.filter(
        (account) => account.name.trim().toLowerCase() === wanted
    );

    if (matches.length === 1) return matches[0]!.id;

    const available = accounts.map((account) => account.name).join(", ") || "none";
    throw new Error(
        matches.length === 0
            ? `${field}: no account named "${name}". Available accounts: ${available}`
            : `${field}: more than one account is named "${name}"`
    );
}
