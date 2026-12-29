import { Router } from "express";
import { requireUserId } from "../helpers";
import { PLAN_LIMITS, countAiMessagesToday, getPlan } from "../../services/shared/plan";

export const planRoutes = Router();

/** The user's plan, its limits, and today's AI message usage. */
planRoutes.get("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const plan = await getPlan(userId);

        res.json({
            plan,
            limits: PLAN_LIMITS[plan],
            aiMessagesToday: await countAiMessagesToday(userId),
        });
    } catch (error) {
        next(error);
    }
});
