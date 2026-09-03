import { z } from "zod";

/**
 * Money as it appears on the wire: a number or a numeric string. Kept free of
 * transforms so `z.toJSONSchema()` can render it for the OpenAPI document.
 */
export const wireMoney = z.union([z.number(), z.string()]).meta({
    description: "Accepts a number or a numeric string; stored as DECIMAL.",
    examples: [42.5, "42.50"],
});

/** The parsing counterpart: validated and normalised to a string so it reaches
 *  Prisma's Decimal without a float round-trip. */
export const money = z
    .union([z.number(), z.string()])
    .refine((value) => value !== "" && Number.isFinite(Number(value)), {
        message: "must be a number",
    })
    .refine((value) => Number(value) >= 0, {
        message: "must not be negative",
    })
    .transform((value) => String(value));

/** Same as `money`, but rejects zero. */
export const positiveMoney = money.refine((value) => Number(value) > 0, {
    message: "must be greater than zero",
});

export const wireDate = z.string().meta({
    format: "date-time",
    description: "ISO 8601 date or date-time.",
    examples: ["2026-08-26", "2026-08-26T14:30:00.000Z"],
});

export const wireTimestamp = z.string().meta({ format: "date-time" });

export const idParamSchema = z.object({
    id: z.uuid("id must be a valid uuid"),
});

export type IdParam = z.infer<typeof idParamSchema>;

/** Fields every persisted row carries back over the wire. */
export const persistedFields = {
    id: z.uuid(),
    userId: z.string(),
    createdAt: wireTimestamp,
    updatedAt: wireTimestamp,
};
