import { Router } from "express";
import { parseId, parseWith, requireUserId } from "../helpers";
import { calendarEventBodySchema, calendarQuerySchema } from "../../schemas";
import { getCalendarData } from "../../controllers/calendar/calendar";
import { createEvent, deleteEvent, listEvents, upsertEvent } from "../../controllers/calendar/events";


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

calendarRouter.get("/events", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        res.json(await listEvents(userId));
    } catch (error) {
        next(error);
    }
});

calendarRouter.post("/events", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const body = parseWith(calendarEventBodySchema, req.body);

        res.status(201).json(await createEvent(body, userId));
    } catch (error) {
        next(error);
    }
});

calendarRouter.put("/events/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const body = parseWith(calendarEventBodySchema, req.body);

        const { event, created } = await upsertEvent(id, body, userId);

        res.status(created ? 201 : 200).json(event);
    } catch (error) {
        next(error);
    }
});

calendarRouter.delete("/events/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        await deleteEvent(id, userId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});
