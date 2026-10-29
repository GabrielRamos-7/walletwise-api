import { GoalStatus } from "@generated/prisma/enums";
import { prisma } from "../../../../lib/prisma";
import { NotFoundError } from "../../../errors";
import { getGoalById, getGoals } from "../../../controllers/goals/get-goals";
import { createGoal, deleteGoal, upsertGoal } from "../../../controllers/goals/goals";
import { createTransaction } from "../../../controllers/transactions/transactions";
import { GOAL_COLORS, GOAL_ICONS, goalBodySchema, transactionBodySchema } from "../../../schemas";
import { parseWith } from "../../helpers";
import { defineTool } from "./define-tool";
import {
    idParameter,
    isoDay,
    requireString,
    resolveAccountId,
    todayIso,
    withoutEmpty,
} from "./tool-helpers";

/** The fields create and update share, declared once. */
const goalFields = {
    name: {
        type: "string",
        description: "What the user is saving for, e.g. \"Viagem para o Japão\".",
    },
    description: {
        type: "string",
        description: "Optional short note about the goal.",
    },
    targetAmount: {
        type: "number",
        description: "The amount to reach. Greater than zero.",
    },
    initialAmount: {
        type: "number",
        description: "What the user had already set aside before creating the goal. Defaults to 0.",
    },
    deadline: {
        type: "string",
        description: "Optional date to reach the target by, in YYYY-MM-DD format.",
    },
    icon: {
        type: "string",
        enum: GOAL_ICONS,
        description: "Pick the one that best fits the goal; defaults to home.",
    },
    color: {
        type: "string",
        enum: GOAL_COLORS,
        description: "Palette slot; defaults to c1. Only set it when the user asks for a colour.",
    },
};

export const getGoalsTool = defineTool({
    declaration: {
        name: "get-goals",
        description: "List the user's savings goals with their progress: current amount, time left and the monthly or weekly contribution still needed. Each goal includes its id, which the other goal tools need.",
        parametersJsonSchema: { type: "object", properties: {} },
    },
    async execute(_args, userId) {
        return getGoals(userId);
    },
});

export const getGoalDetailsTool = defineTool({
    declaration: {
        name: "get-goal-details",
        description: "One goal in detail: everything get-goals returns plus the remaining amount, completion percentage and every contribution made to it.",
        parametersJsonSchema: {
            type: "object",
            properties: { id: idParameter("get-goals") },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        return getGoalById(requireString(args, "id"), userId);
    },
});

export const createGoalTool = defineTool({
    declaration: {
        name: "create-goal",
        description: "Create a savings goal. Needs a name and a target amount; a deadline is optional but lets the app work out the contribution needed per month.",
        parametersJsonSchema: {
            type: "object",
            properties: goalFields,
            required: ["name", "targetAmount"],
        },
    },
    async execute(args, userId) {
        const body = parseWith(goalBodySchema, withoutEmpty(args));

        return createGoal(body, userId);
    },
});

export const updateGoalTool = defineTool({
    declaration: {
        name: "update-goal",
        description: "Change a goal, or mark it COMPLETED or CANCELLED. Needs its id (from get-goals) and only the fields that change; everything else is kept. To add money to a goal use contribute-to-goal, not this.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                id: idParameter("get-goals"),
                ...goalFields,
                status: {
                    type: "string",
                    enum: Object.values(GoalStatus),
                },
            },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const { id: _id, ...changes } = withoutEmpty(args);
        const id = requireString(args, "id");

        const existing = await prisma.goals.findFirst({ where: { id, userId } });
        if (!existing) throw new NotFoundError("Goal not found");

        // upsertGoal replaces the row, and the schema fills defaults for what
        // is missing - so everything not being changed is carried over.
        const body = parseWith(goalBodySchema, {
            name: changes.name ?? existing.name,
            description: changes.description ?? existing.description,
            icon: changes.icon ?? existing.icon,
            color: changes.color ?? existing.color,
            targetAmount: changes.targetAmount ?? existing.targetAmount.toString(),
            initialAmount: changes.initialAmount ?? existing.initialAmount.toString(),
            deadline: changes.deadline ?? (existing.deadline && isoDay(existing.deadline)),
            status: changes.status ?? existing.status,
        });

        const { goal } = await upsertGoal(id, body, userId);
        return goal;
    },
});

export const deleteGoalTool = defineTool({
    declaration: {
        name: "delete-goal",
        description: "Permanently delete a goal. Its contributions stay as ordinary transactions, so account balances do not change. Needs its id (from get-goals). Irreversible: confirm with the user first.",
        parametersJsonSchema: {
            type: "object",
            properties: { id: idParameter("get-goals") },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const id = requireString(args, "id");

        await deleteGoal(id, userId);

        return { deleted: true, id };
    },
});

export const contributeToGoalTool = defineTool({
    declaration: {
        name: "contribute-to-goal",
        description: "Move money from one of the user's accounts into a goal. The amount leaves that account's balance and counts towards the goal. Needs the goal's id (from get-goals), the amount and the account's name.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                goalId: idParameter("get-goals"),
                amount: {
                    type: "number",
                    description: "Positive amount being set aside.",
                },
                accountName: {
                    type: "string",
                    description: "Exact name of the account the money comes from.",
                },
                date: {
                    type: "string",
                    description: "Date in YYYY-MM-DD format. Defaults to today.",
                },
            },
            required: ["goalId", "amount", "accountName"],
        },
    },
    async execute(args, userId) {
        const a = withoutEmpty(args);
        const goalId = requireString(a, "goalId");

        const goal = await prisma.goals.findFirst({
            where: { id: goalId, userId },
            select: { name: true },
        });
        if (!goal) throw new NotFoundError("Goal not found");

        // The same shape the Metas page's contribution form sends: an expense
        // in the GOALS category, moved by GOAL_TRANSFER, linked to the goal.
        const body = parseWith(transactionBodySchema, {
            accountId: await resolveAccountId(requireString(a, "accountName"), userId),
            name: `Aporte · ${goal.name}`,
            type: "EXPENSE",
            amount: a.amount,
            category: "GOALS",
            paymentMethod: "GOAL_TRANSFER",
            date: a.date ?? todayIso(),
            goalId,
        });

        return createTransaction(body, userId);
    },
});

export const goalTools = [
    getGoalsTool,
    getGoalDetailsTool,
    createGoalTool,
    updateGoalTool,
    deleteGoalTool,
    contributeToGoalTool,
];
