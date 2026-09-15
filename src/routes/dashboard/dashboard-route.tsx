import { Router } from "express";
import { dashboardQuerySchema, transactionBodySchema, transactionQuerySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import { getDashboardData } from "../../controllers/dashboard/get-dashboard";


export const dashboardRoute = Router();
dashboardRoute.get("/", async (req, res, next) => {
  try {
    const userId = await requireUserId(req);
    const query = parseWith(dashboardQuerySchema, req.query);
    const result = await getDashboardData(query, userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});