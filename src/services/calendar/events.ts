import { prisma } from "../../../lib/prisma";
import type { CalendarEvent } from "@generated/prisma/client";
import { NotFoundError } from "../../errors";
import type { CalendarEventBody } from "../../schemas";
import { assertUpsertAllowed } from "../shared/shared";
import { invalidate } from "../shared/cache";

/**
 * The columns are startTime/endTime, but an event is a range of whole days:
 * the API speaks startDate/endDate (inclusive), stored at UTC midnight like
 * every other date here.
 */
export function toEventResponse(event: CalendarEvent) {
    return {
        id: event.id,
        userId: event.userId,
        title: event.title,
        startDate: event.startTime,
        endDate: event.endTime,
        color: event.color,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
    };
}

function toData(input: CalendarEventBody) {
    return {
        title: input.title,
        startTime: input.startDate,
        endTime: input.endDate,
        color: input.color,
    };
}

/** Every event the user has, earliest first. The calendar itself reads them
 *  per month through GET /api/calendar; this is the plain collection. */
export async function listEvents(userId: string) {
    const events = await prisma.calendarEvent.findMany({
        where: { userId },
        orderBy: { startTime: "asc" },
    });

    return events.map(toEventResponse);
}

export async function createEvent(input: CalendarEventBody, userId: string) {
    const event = await prisma.calendarEvent.create({
        data: { ...toData(input), userId },
    });
    await invalidate(userId, "events");

    return toEventResponse(event);
}

export async function upsertEvent(id: string, input: CalendarEventBody, userId: string) {
    const existed = await assertUpsertAllowed(
        (rowId) =>
            prisma.calendarEvent.findUnique({
                where: { id: rowId },
                select: { userId: true },
            }),
        id,
        userId,
        "Event not found"
    );

    const event = await prisma.calendarEvent.upsert({
        where: { id },
        update: toData(input),
        create: { ...toData(input), id, userId },
    });
    await invalidate(userId, "events");

    return { event: toEventResponse(event), created: !existed };
}

export async function deleteEvent(id: string, userId: string) {
    const { count } = await prisma.calendarEvent.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError("Event not found");

    await invalidate(userId, "events");
}
