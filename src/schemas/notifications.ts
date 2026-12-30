import { z } from "zod";
import { NotificationType } from "@generated/prisma/enums";
import { persistedFields, wireTimestamp } from "./common";

export const notificationTypeSchema = z.enum(NotificationType);

/** Documentation source of truth - see transactions.ts for the pattern. */
export const notificationWireSchema = z.object({
    type: notificationTypeSchema.optional(),
    title: z.string().trim().min(1, "title is required").max(120),
    message: z.string().trim().min(1, "message is required").max(500),
});

export const notificationBodySchema = notificationWireSchema.extend({
    type: notificationTypeSchema
        .optional()
        .transform((value) => value ?? NotificationType.INFO),
});

export type NotificationBody = z.infer<typeof notificationBodySchema>;

export const notificationReadSchema = z.object({ read: z.boolean() });

export const notificationQuerySchema = z.object({
    unread: z.enum(["true", "false"]).optional().meta({
        description: "true returns only unread notifications.",
    }),
});

export const notificationResponseSchema = notificationWireSchema.extend({
    ...persistedFields,
    type: notificationTypeSchema,
    readAt: wireTimestamp.nullable(),
});
