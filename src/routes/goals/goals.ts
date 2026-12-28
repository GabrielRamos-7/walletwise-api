import { Router } from "express";
import { goalBodySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import {
    createGoal,
    deleteGoal,
    upsertGoal,
} from "../../services/goals/goals";
import { getGoalById, getGoals } from "../../services/goals/get-goals";
import { sendCached } from "../../services/shared/cache";
import { today } from "../../../lib/dates";

export const goalsRoutes = Router();

goalsRoutes.get("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        await sendCached(
            res,
            { userId, name: "goals", variant: { day: today() }, scopes: ["goals", "tx"] },
            () => getGoals(userId)
        );
    } catch (error) {
        next(error);
    }
});

goalsRoutes.get("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        await sendCached(
            res,
            { userId, name: "goal", variant: { id, day: today() }, scopes: ["goals", "tx"] },
            () => getGoalById(id, userId)
        );
    } catch (error) {
        next(error);
    }
});

goalsRoutes.post("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const body = parseWith(goalBodySchema, req.body);

        res.status(201).json(await createGoal(body, userId));
    } catch (error) {
        next(error);
    }
});

goalsRoutes.put("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const body = parseWith(goalBodySchema, req.body);

        const { goal, created } = await upsertGoal(id, body, userId);

        res.status(created ? 201 : 200).json(goal);
    } catch (error) {
        next(error);
    }
});

goalsRoutes.delete("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        await deleteGoal(id, userId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});
