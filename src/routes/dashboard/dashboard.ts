import { Router } from "express";
import { categoryChartQuerySchema, dashboardQuerySchema, lineChartQuerySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import { getDashboardData } from "../../services/dashboard/dashboard-page";
import { getLineChart } from "../../services/dashboard/line-chart";
import { getCategoryChart } from "../../services/dashboard/category-chart";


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
dashboardRoute.get("/line-chart", async (req, res, next) => {
  try {
    const userId = await requireUserId(req);
    const query = parseWith(lineChartQuerySchema, req.query);
    const result = await getLineChart(query, userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});
dashboardRoute.get("/category-chart", async (req, res, next) => {
  try {
    const userId = await requireUserId(req);
    const query = parseWith(categoryChartQuerySchema, req.query);
    const result = await getCategoryChart(query, userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});
