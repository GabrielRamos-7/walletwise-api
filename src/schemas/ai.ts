import { z } from "zod";

export const aiMessageSchema = z.object({
  conversationId: z.string().min(1).optional(),

  message: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(4000, "Message is too long"),
});

/** Conversation ids are cuids, so `parseId`'s uuid check does not apply. */
export const conversationParamSchema = z.object({
  id: z.string().min(1, "id is required"),
});

export const conversationTitleSchema = z.object({
  title: z.string().trim().min(1, "title is required").max(80),
});
