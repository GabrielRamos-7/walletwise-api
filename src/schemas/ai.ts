import { z } from "zod";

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
