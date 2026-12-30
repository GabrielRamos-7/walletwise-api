import { Router } from "express";
import {
    notificationBodySchema,
    notificationQuerySchema,
    notificationReadSchema,
} from "../../schemas";
import {
    createNotification,
    deleteNotification,
    getNotificationById,
    listNotifications,
    markAllNotificationsRead,
    setNotificationRead,
    upsertNotification,
} from "../../services/notifications/notifications";
import { parseId, parseWith, requireUserId } from "../helpers";

export const notificationsRoutes = Router();

notificationsRoutes.get("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const { unread } = parseWith(notificationQuerySchema, req.query);

        res.json(await listNotifications(userId, unread === "true"));
    } catch (error) {
        next(error);
    }
});

notificationsRoutes.get("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        res.json(await getNotificationById(parseId(req), userId));
    } catch (error) {
        next(error);
    }
});

notificationsRoutes.post("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const body = parseWith(notificationBodySchema, req.body);

        res.status(201).json(await createNotification(body, userId));
    } catch (error) {
        next(error);
    }
});

notificationsRoutes.put("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const body = parseWith(notificationBodySchema, req.body);

        const { notification, created } = await upsertNotification(id, body, userId);

        res.status(created ? 201 : 200).json(notification);
    } catch (error) {
        next(error);
    }
});

notificationsRoutes.patch("/read", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        await markAllNotificationsRead(userId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});

notificationsRoutes.patch("/:id/read", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const { read } = parseWith(notificationReadSchema, req.body);

        res.json(await setNotificationRead(id, read, userId));
    } catch (error) {
        next(error);
    }
});

notificationsRoutes.delete("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        await deleteNotification(parseId(req), userId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});
