import { z } from "zod";
import { persistedFields, wireTimestamp } from "./common";

export const aiMessageSchema = z.object({
  conversationId: z.uuid("conversationId must be a valid uuid").optional(),

  message: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(4000, "Message is too long"),
});

export const conversationTitleSchema = z.object({
  title: z.string().trim().min(1, "title is required").max(80),
});

export const conversationListResponseSchema = z.object({
  conversations: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      createdAt: wireTimestamp,
      updatedAt: wireTimestamp,
    })
  ),
});

export const conversationMessagesResponseSchema = z.object({
  messages: z.array(
    z.object({
      id: z.uuid(),
      role: z.enum(["USER", "ASSISTANT"]),
      content: z.string(),
      status: z.enum(["PENDING", "COMPLETED", "FAILED"]),
      createdAt: wireTimestamp,
    })
  ),
});

export const conversationRenameResponseSchema = z.object({
  result: z.object({
    ...persistedFields,
    title: z.string(),
    lastInteractionId: z.string().nullable(),
  }),
});
