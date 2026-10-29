import { prisma } from "../../../../lib/prisma";
import { NotFoundError } from "../../../errors";
import { calendarRange } from "../../../controllers/calendar/calendar";
import {
    createEvent,
    deleteEvent,
    listEvents,
    upsertEvent,
} from "../../../controllers/calendar/events";
import { calendarEventBodySchema, calendarQuerySchema, EVENT_COLORS } from "../../../schemas";
import { parseWith } from "../../helpers";
import { defineTool } from "./define-tool";
import { idParameter, isoDay, requireString, withoutEmpty } from "./tool-helpers";

/** The fields create and update share, declared once. */
const eventFields = {
    title: {
        type: "string",
        description: "What the event is, e.g. \"Férias\" or \"Vencimento do IPVA\".",
    },
    startDate: {
        type: "string",
        description: "First day of the event, in YYYY-MM-DD format.",
    },
    endDate: {
        type: "string",
        description: "Last day of the event, inclusive, in YYYY-MM-DD format. Omit it for a one-day event.",
    },
    color: {
        type: "string",
        enum: EVENT_COLORS,
        description: "Palette token; defaults to c5. Only set it when the user asks for a colour.",
    },
};

export const getCalendarEventsTool = defineTool({
    declaration: {
        name: "get-calendar-events",
        description: "List the user's calendar events (date ranges such as trips or due dates), earliest first. Each event includes its id, which the update and delete tools need.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                month: {
                    type: "string",
                    description: "Optional month in YYYY-MM format: only events overlapping it are returned. Omit it for every event.",
                },
            },
        },
    },
    async execute(args, userId) {
        const { month } = withoutEmpty(args);
        const events = await listEvents(userId);
        if (month === undefined) return events;

        const { monthStart, nextMonthStart } = calendarRange(
            parseWith(calendarQuerySchema, { month }).month
        );
        return events.filter(
            (event) => event.startDate < nextMonthStart && event.endDate >= monthStart
        );
    },
});

export const createCalendarEventTool = defineTool({
    declaration: {
        name: "create-calendar-event",
        description: "Add an event to the user's calendar. Needs a title and a start date; without an end date it lasts one day.",
        parametersJsonSchema: {
            type: "object",
            properties: eventFields,
            required: ["title", "startDate"],
        },
    },
    async execute(args, userId) {
        const a = withoutEmpty(args);

        const body = parseWith(calendarEventBodySchema, {
            title: a.title,
            startDate: a.startDate,
            endDate: a.endDate ?? a.startDate,
            color: a.color ?? EVENT_COLORS[0],
        });

        return createEvent(body, userId);
    },
});

export const updateCalendarEventTool = defineTool({
    declaration: {
        name: "update-calendar-event",
        description: "Change a calendar event. Needs its id (from get-calendar-events) and only the fields that change; everything else is kept.",
        parametersJsonSchema: {
            type: "object",
            properties: {
                id: idParameter("get-calendar-events"),
                ...eventFields,
            },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const { id: _id, ...changes } = withoutEmpty(args);
        const id = requireString(args, "id");

        const existing = await prisma.calendarEvent.findFirst({ where: { id, userId } });
        if (!existing) throw new NotFoundError("Event not found");

        const body = parseWith(calendarEventBodySchema, {
            title: changes.title ?? existing.title,
            startDate: changes.startDate ?? isoDay(existing.startTime),
            endDate: changes.endDate ?? isoDay(existing.endTime),
            color: changes.color ?? existing.color,
        });

        const { event } = await upsertEvent(id, body, userId);
        return event;
    },
});

export const deleteCalendarEventTool = defineTool({
    declaration: {
        name: "delete-calendar-event",
        description: "Permanently delete a calendar event. Needs its id (from get-calendar-events). Irreversible: confirm with the user first.",
        parametersJsonSchema: {
            type: "object",
            properties: { id: idParameter("get-calendar-events") },
            required: ["id"],
        },
    },
    async execute(args, userId) {
        const id = requireString(args, "id");

        await deleteEvent(id, userId);

        return { deleted: true, id };
    },
});

export const calendarTools = [
    getCalendarEventsTool,
    createCalendarEventTool,
    updateCalendarEventTool,
    deleteCalendarEventTool,
];
