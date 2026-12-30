import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { NotificationBody } from "../../schemas";
import { assertUpsertAllowed } from "../shared/shared";

const NOT_FOUND = "Notification not found";

/** How many the list returns. Older ones stay stored. */
const LIST_LIMIT = 100;

export function listNotifications(userId: string, onlyUnread = false) {
    return prisma.notification.findMany({
        where: { userId, ...(onlyUnread && { readAt: null }) },
        orderBy: { createdAt: "desc" },
        take: LIST_LIMIT,
    });
}

export async function getNotificationById(id: string, userId: string) {
    const notification = await prisma.notification.findFirst({
        where: { id, userId },
    });

    if (!notification) throw new NotFoundError(NOT_FOUND);

    return notification;
}

export function createNotification(input: NotificationBody, userId: string) {
    return prisma.notification.create({ data: { ...input, userId } });
}

/** An edit leaves the read state alone; it has its own endpoint. */
export async function upsertNotification(id: string, input: NotificationBody, userId: string) {
    const existed = await assertUpsertAllowed(
        (rowId) =>
            prisma.notification.findUnique({
                where: { id: rowId },
                select: { userId: true },
            }),
        id,
        userId,
        NOT_FOUND
    );

    const notification = await prisma.notification.upsert({
        where: { id },
        update: input,
        create: { ...input, id, userId },
    });

    return { notification, created: !existed };
}

/** Marking a read notification as read again keeps its first `readAt`. */
export async function setNotificationRead(id: string, read: boolean, userId: string) {
    await prisma.notification.updateMany({
        where: { id, userId, readAt: read ? null : { not: null } },
        data: { readAt: read ? new Date() : null },
    });

    // Also the ownership check: someone else's id is a 404.
    return getNotificationById(id, userId);
}

export async function deleteNotification(id: string, userId: string) {
    const { count } = await prisma.notification.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError(NOT_FOUND);
}

export async function markAllNotificationsRead(userId: string) {
    await prisma.notification.updateMany({
        where: { userId, readAt: null },
        data: { readAt: new Date() },
    });
}
