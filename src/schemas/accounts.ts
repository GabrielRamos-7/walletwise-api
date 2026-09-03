import { z } from "zod";
import { AccountType } from "@generated/prisma/enums";
import { money, persistedFields, wireMoney } from "./common";

export const accountTypeSchema = z.enum(AccountType);

/** Documentation source of truth - see transactions.ts for the pattern. */
export const accountWireSchema = z.object({
    name: z.string().trim().min(1, "name is required").max(120),
    type: accountTypeSchema,
    institution: z.string().trim().max(120).nullish(),
    balance: wireMoney.optional(),
});

/**
 * Optionals are resolved to concrete values here rather than left as
 * `undefined`, which `exactOptionalPropertyTypes` would refuse to hand to
 * Prisma. Defaults mirror the ones in schema.prisma.
 */
export const accountBodySchema = accountWireSchema.extend({
    institution: z
        .string()
        .trim()
        .max(120)
        .nullish()
        .transform((value) => value ?? null),
    balance: money.optional().transform((value) => value ?? "0"),
});

export type AccountBody = z.infer<typeof accountBodySchema>;

export const accountResponseSchema = accountWireSchema.extend({
    ...persistedFields,
    balance: z.string().meta({
        description: "DECIMAL(12,2) serialised as a string.",
        examples: ["1500.00"],
    }),
});
