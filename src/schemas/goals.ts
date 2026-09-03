import { z } from "zod";
import { GoalStatus } from "@generated/prisma/enums";
import {
    money,
    persistedFields,
    positiveMoney,
    wireDate,
    wireMoney,
} from "./common";

export const goalStatusSchema = z.enum(GoalStatus);

/** Documentation source of truth - see transactions.ts for the pattern. */
export const goalWireSchema = z.object({
    name: z.string().trim().min(1, "name is required").max(120),
    targetAmount: wireMoney,
    currentAmount: wireMoney.optional(),
    deadline: wireDate.nullish(),
    status: goalStatusSchema.optional(),
});

/**
 * Optionals are resolved to concrete values here rather than left as
 * `undefined`, which `exactOptionalPropertyTypes` would refuse to hand to
 * Prisma. Defaults mirror the ones in schema.prisma.
 */
export const goalBodySchema = goalWireSchema.extend({
    targetAmount: positiveMoney,
    // Progress may legitimately be zero, so this one allows it.
    currentAmount: money.optional().transform((value) => value ?? "0"),
    deadline: z.coerce
        .date()
        .nullish()
        .transform((value) => value ?? null),
    status: goalStatusSchema
        .optional()
        .transform((value) => value ?? GoalStatus.ACTIVE),
});

export type GoalBody = z.infer<typeof goalBodySchema>;

export const goalResponseSchema = goalWireSchema.extend({
    ...persistedFields,
    targetAmount: z.string().meta({
        description: "DECIMAL(12,2) serialised as a string.",
        examples: ["10000.00"],
    }),
    currentAmount: z.string().meta({ examples: ["2500.00"] }),
    status: goalStatusSchema,
});
