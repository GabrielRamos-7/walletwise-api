import { z } from "zod";
import { persistedFields, wireDate, wireTimestamp } from "./common";

export const calendarQuerySchema = z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
});

/**
 * Event colours as palette token names, in the design's picker order. The
 * client resolves each to `var(--ww-<token>)`, so an event follows the theme.
 */
export const EVENT_COLORS = [
    "c5",
    "c6",
    "c8",
    "c3",
    "c1",
    "e-blue",
    "c7",
    "e-green",
    "e-lime",
    "e-amber",
    "e-orange",
    "e-red",
    "e-rose",
    "e-pink",
    "e-slate",
] as const;

export const eventColorSchema = z.enum(EVENT_COLORS);

/** Documentation source of truth - see transactions.ts for the pattern. */
export const calendarEventWireSchema = z.object({
    title: z.string().trim().min(1, "title is required").max(120),
    startDate: wireDate.meta({ description: "First day of the event." }),
    endDate: wireDate.meta({ description: "Last day of the event, inclusive." }),
    color: eventColorSchema,
});

export const calendarEventBodySchema = calendarEventWireSchema
    .extend({
        startDate: z.coerce.date(),
        endDate: z.coerce.date(),
    })
    .refine((body) => body.endDate >= body.startDate, {
        message: "endDate must be on or after startDate",
        path: ["endDate"],
    });

export type CalendarEventBody = z.infer<typeof calendarEventBodySchema>;

export const calendarEventResponseSchema = calendarEventWireSchema.extend({
    ...persistedFields,
    startDate: wireTimestamp,
    endDate: wireTimestamp,
});
