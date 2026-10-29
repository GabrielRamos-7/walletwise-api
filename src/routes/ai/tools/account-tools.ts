import { AccountType } from "@generated/prisma/enums";
import { prisma } from "../../../../lib/prisma";
import { NotFoundError } from "../../../errors";
import {
    createAccount,
    deleteAccount,
    listAccounts,
    upsertAccount,
} from "../../../controllers/accounts/accounts";
import { syncRecurrentTransactions } from "../../../controllers/recurrent-transactions/sync";
import { accountBodySchema } from "../../../schemas";
import { parseWith } from "../../helpers";
import { defineTool } from "./define-tool";
import { idParameter, requireString, withoutEmpty } from "./tool-helpers";

/** The fields create and update share, declared once. */
const accountFields = {
    name: {
        type: "string",
        description: "Name the user knows the account by, e.g. \"Nubank\" or \"Carteira\".",
    },
    type: {
        type: "string",
        enum: Object.values(AccountType),
        description: "CHECKING is a current account, SAVINGS a savings account, CASH physical money.",
    },
    institution: {
        type: "string",
        description: "Optional bank or institution holding the account.",
    },
    balance: {
        type: "number",
        description: "The account's balance, never negative. Transactions move it on their own; set it only to state an opening balance or to correct it when the user asks.",
    },
};

export const getAccountsTool = defineTool({
    declaration: {
        name: "get-accounts",
        description: "List the user's financial accounts with their current balances. Each account includes its id, which the update and delete tools need.",
        parametersJsonSchema: { type: "object", properties: {} },
    },
    async execute(_args, userId) {
        // Same as the accounts route: balances include due recurrences.
        await syncRecurrentTransactions(userId);

        const accounts = await listAccounts(userId);
        return accounts.map(({ id, name, type, institution, balance }) => ({
            id,
            name,
            type,
            institution,
            balance,
        }));
    },
});

export const createAccountTool = defineTool({
    declaration: {
        name: "create-account",
        description: "Create a financial account. Needs a name and a type; the balance starts at 0 unless an opening balance is given.",
        parametersJsonSchema: {
            type: "object",
            properties: accountFields,
            required: ["name", "type"],
        },
    },
    async execute(args, userId) {
        const body = parseWith(accountBodySchema, withoutEmpty(args));

        return createAccount(body, userId);
    },
});

export const updateAccountTool = defineTool({
    declaration: {
        name: "update-account",
        description: "Rename an account, or change its type, institution or balance. Needs its id (from get-accounts) and only the fields that change; everything else is kept.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                id: idParameter("get-accounts"),
                ...accountFields,
            },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const { id: _id, ...changes } = withoutEmpty(args);
        const id = requireString(args, "id");

        const existing = await prisma.financialAccount.findFirst({ where: { id, userId } });
        if (!existing) throw new NotFoundError("Account not found");

        // upsertAccount replaces the row, and a missing balance parses to "0":
        // without carrying it over, a rename would wipe the balance.
        const body = parseWith(accountBodySchema, {
            name: changes.name ?? existing.name,
            type: changes.type ?? existing.type,
            institution: changes.institution ?? existing.institution,
            balance: changes.balance ?? existing.balance.toString(),
        });

        const { account } = await upsertAccount(id, body, userId);
        return account;
    },
});

export const deleteAccountTool = defineTool({
    declaration: {
        name: "delete-account",
        description: "Permanently delete an account together with every transaction and recurrent transaction on it. Needs its id (from get-accounts). Irreversible: confirm with the user first, saying that its transactions go too.",
        parametersJsonSchema: {
            type: "object",
            properties: { id: idParameter("get-accounts") },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const id = requireString(args, "id");

        await deleteAccount(id, userId);

        return { deleted: true, id };
    },
});

export const accountTools = [
    getAccountsTool,
    createAccountTool,
    updateAccountTool,
    deleteAccountTool,
];
