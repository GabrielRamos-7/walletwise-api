import { Router } from "express";
import { goalBodySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import {
    createGoal,
    deleteGoal,
    upsertGoal,
} from "../../controllers/goals/goals";
import { getGoalById, getGoals } from "../../controllers/goals/get-goals";

export const goalsRoutes = Router();

goalsRoutes.get("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        res.json(await getGoals(userId));
    } catch (error) {
        next(error);
    }
});

goalsRoutes.get("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        res.json(await getGoalById(id, userId));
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
