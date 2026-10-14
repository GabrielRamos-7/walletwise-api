import { Router } from "express";
import { parseWith, requireUserId } from "../helpers";
import { calendarQuerySchema } from "../../schemas";
import { getCalendarData } from "../../controllers/calendar/calendar";


export const calendarRouter = Router();

calendarRouter.get('/', async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const query = parseWith(calendarQuerySchema, req.query);
        const result = await getCalendarData(query, userId);
        res.json(result);
    } catch (error) {
        next(error);
    }
})