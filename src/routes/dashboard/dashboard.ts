import { Router } from "express";
import { categoryChartQuerySchema, dashboardQuerySchema, lineChartQuerySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import { getDashboardData } from "../../services/dashboard/dashboard-page";
import { getLineChart } from "../../services/dashboard/line-chart";
import { getCategoryChart } from "../../services/dashboard/category-chart";
import { sendCached } from "../../services/shared/cache";
import { syncRecurrentTransactions } from "../../services/recurrent-transactions/sync";
import { today } from "../../../lib/dates";


export const dashboardRoute = Router();

/**
 * The period a chart covers, as a cache key: an explicit range wins over the
 * month, and no month means the user's current one.
 */
function chartWindow(month?: string, rangeStartDate?: string, rangeEndDate?: string) {
  if (rangeStartDate && rangeEndDate) return { rangeStartDate, rangeEndDate };

  return { month: month ?? today().toISOString().slice(0, 7) };
}

dashboardRoute.get("/", async (req, res, next) => {
  try {
    const userId = await requireUserId(req);
    const query = parseWith(dashboardQuerySchema, req.query);
    // Before the lookup: a recurrence falling due invalidates the entry.
    await syncRecurrentTransactions(userId);
    await sendCached(
      res,
      {
        userId,
        name: "dashboard",
        variant: { accountId: query.accountId, day: today() },
        scopes: ["accounts", "tx", "recurrent"],
      },
      () => getDashboardData(query, userId)
    );
  } catch (error) {
    next(error);
  }
});
dashboardRoute.get("/line-chart", async (req, res, next) => {
  try {
    const userId = await requireUserId(req);
    const query = parseWith(lineChartQuerySchema, req.query);
    const { accountId, rangeType, rangeStartDate, rangeEndDate } = query;
    await syncRecurrentTransactions(userId);
    await sendCached(
      res,
      {
        userId,
        name: "line-chart",
        variant: { accountId, rangeType, ...chartWindow(query.month, rangeStartDate, rangeEndDate) },
        scopes: ["tx"],
      },
      () => getLineChart(query, userId)
    );
  } catch (error) {
    next(error);
  }
});
dashboardRoute.get("/category-chart", async (req, res, next) => {
  try {
    const userId = await requireUserId(req);
    const query = parseWith(categoryChartQuerySchema, req.query);
    const { accountId, rangeStartDate, rangeEndDate } = query;
    await syncRecurrentTransactions(userId);
    await sendCached(
      res,
      {
        userId,
        name: "category-chart",
        variant: { accountId, ...chartWindow(query.month, rangeStartDate, rangeEndDate) },
        scopes: ["tx"],
      },
      () => getCategoryChart(query, userId)
    );
  } catch (error) {
    next(error);
  }
});
