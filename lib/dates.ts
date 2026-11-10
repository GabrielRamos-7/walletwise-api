import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";

/**
 * Calendar dates - transactions, recurrences, events, deadlines - are stored
 * as UTC midnight of the day they fall on. Anything compared with them has to
 * be built the same way: local midnight, or a raw `new Date()` instant, sits
 * hours off them and shifts results by a day.
 *
 * "Today" is the user's calendar day, read in their own time zone (stored on
 * the user, kept in step with the browser by the frontend) - never the
 * server's, which knows nothing about where the user is.
 */

/** Until a user's browser reports theirs, and for code outside a request. */
export const DEFAULT_TIME_ZONE = "America/Sao_Paulo";

export function isTimeZone(value: string) {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

/*
 * The zone travels with the request rather than through every signature:
 * `today()` is needed deep inside the recurrence sync, the goal maths and the
 * AI tools. The scope opens before routing; `requireUserId` fills it in once
 * the session - which carries the zone - is resolved.
 */
const requestScope = new AsyncLocalStorage<{ timeZone: string }>();

export const timeZoneScope: RequestHandler = (_req, _res, next) => {
    requestScope.run({ timeZone: DEFAULT_TIME_ZONE }, next);
};

/** Ignores a missing or unknown zone: the request keeps the default. */
export function setRequestTimeZone(timeZone: string | null | undefined) {
    const scope = requestScope.getStore();
    if (scope && timeZone && isTimeZone(timeZone)) scope.timeZone = timeZone;
}

function currentTimeZone() {
    return requestScope.getStore()?.timeZone ?? DEFAULT_TIME_ZONE;
}

export function utcDay(year: number, monthIndex: number, day: number) {
    return new Date(Date.UTC(year, monthIndex, day));
}

/** A "YYYY-MM-DD" string as a stored date, `dayOffset` days later. */
export function parseIsoDay(isoDate: string, dayOffset = 0) {
    const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number];
    return utcDay(year, month - 1, day + dayOffset);
}

/** The user's calendar day an instant (`createdAt`, now) falls on, as a stored date. */
export function calendarDayOf(instant: Date) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: currentTimeZone(),
        year: "numeric",
        month: "numeric",
        day: "numeric",
    }).formatToParts(instant);
    const part = (type: "year" | "month" | "day") =>
        Number(parts.find((entry) => entry.type === type)!.value);

    return utcDay(part("year"), part("month") - 1, part("day"));
}

export function today() {
    return calendarDayOf(new Date());
}
