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

/** What GET /api/calendar returns. */
export const calendarMonthResponseSchema = z.object({
    month: z.string().meta({ examples: ["2026-10"] }),
    gridStart: wireTimestamp.meta({ description: "The Monday the visible grid starts on." }),
    gridEnd: wireTimestamp.meta({ description: "Exclusive: the day after the grid's last Sunday." }),
    transactions: z
        .record(
            z.string(),
            z.object({
                total: z.string(),
                transactions: z.array(
                    z.object({
                        id: z.string().meta({
                            description: 'A uuid, or "projected:<ruleId>:<date>" for an upcoming recurrence.',
                        }),
                        name: z.string(),
                        date: wireTimestamp,
                        amount: z.string(),
                        type: z.string(),
                        category: z.string(),
                        paymentMethod: z.string(),
                        accountId: z.uuid(),
                        accountName: z.string(),
                        recurrentTransactionId: z.uuid().nullable(),
                        frequency: z.string().nullable(),
                        projected: z.boolean(),
                    })
                ),
            })
        )
        .meta({ description: 'Keyed by day, "YYYY-MM-DD". Covers the month itself.' }),
    events: z
        .array(calendarEventResponseSchema)
        .meta({ description: "Events overlapping the visible grid." }),
    goals: z
        .array(
            z.object({
                id: z.uuid(),
                name: z.string(),
                color: z.string(),
                start: wireTimestamp,
                end: wireTimestamp,
            })
        )
        .meta({ description: "Active goals with a deadline, from creation to deadline." }),
});
