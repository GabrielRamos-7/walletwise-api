import { z } from "zod";

export const aiMessageSchema = z.object({
  conversationId: z.string().min(1).optional(),

  message: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(4000, "Message is too long"),
});

export const conversationIdSchema = z.uuid
