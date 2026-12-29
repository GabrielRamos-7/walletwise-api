import { Router, type Response } from "express";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, isStepCount, streamText, type ModelMessage } from "ai";
import { today } from "../../../lib/dates";
import { aiMessageSchema, conversationTitleSchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import { SYSTEM_PROMPT } from "./system-prompt";
import { createTools } from "./tools";
import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import { assertCanSendAiMessage } from "../../services/shared/plan";
import { invalidate, sendCached } from "../../services/shared/cache";

export const aiRoutes = Router();

/**
 * Explicit key: the provider's default variable, GOOGLE_GENERATIVE_AI_API_KEY,
 * holds a different, free-tier key whose rate limits stall replies. Missing,
 * the provider would quietly fall back to that one, so refuse to start.
 */
const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error("GEMINI_API_KEY is not set");

const google = createGoogleGenerativeAI({ apiKey });

const model = google("gemini-3.8-flash");

/** A small, cheap model is plenty for naming a conversation. */
const titleModel = google("gemini-3.5-flash-lite");

/** Tool round-trips allowed per message: enough to look up, act and confirm. */
const MAX_STEPS = 10;

/** How many stored messages the model is shown. Older ones are left out. */
const HISTORY_LIMIT = 20;

const TITLE_MAX_LENGTH = 80;

/**
 * Stored rows (oldest first) as the model's conversation. Only the text is
 * kept, not tool calls or results: the model fetches fresh figures through its
 * tools, as the system prompt requires.
 *
 * Providers reject a thread that opens with the assistant or has empty turns,
 * and a reply that failed before any text leaves two user turns in a row, so
 * those are folded together or dropped.
 */
function toModelMessages(
    rows: { role: "USER" | "ASSISTANT"; content: string }[]
): ModelMessage[] {
    const messages: ModelMessage[] = [];

    for (const { role, content } of rows) {
        const text = content.trim();
        if (!text) continue;

        const next = role === "USER" ? "user" : "assistant";
        const last = messages[messages.length - 1];

        if (last && last.role === next && typeof last.content === "string") {
            last.content += `\n\n${text}`;
        } else if (last || next === "user") {
            messages.push({ role: next, content: text });
        }
    }

    return messages;
}

const TITLE_INSTRUCTIONS = `You name conversations in a personal finance app. Given the user's first message, reply with a short title for its subject.
- Same language as the message (Brazilian Portuguese when unsure).
- At most 5 words, no more than 40 characters.
- Describe the subject, not the request: "Gastos de outubro", not "Quanto gastei em outubro?".
- Reply with the title only: no quotes, no markdown, no trailing punctuation, no emojis.`;

/**
 * The title used when the model cannot supply one: the message itself, cut at
 * a word boundary. Mirrors `conversationTitle` on the frontend, so the entry
 * the chat shows optimistically matches what is stored.
 */
function fallbackTitle(message: string) {
    let title = message.replace(/\s+/g, " ").trim().replace(/[?!.]+$/, "");
    if (title.length > 40) {
        title = title.slice(0, 40);
        const lastSpace = title.lastIndexOf(" ");
        if (lastSpace > 20) title = title.slice(0, lastSpace);
        title += "…";
    }
    return title.charAt(0).toUpperCase() + title.slice(1);
}

/** Names a conversation after its first message. Never rejects: falls back. */
async function generateTitle(message: string, abortSignal: AbortSignal) {
    try {
        const { text } = await generateText({
            model: titleModel,
            instructions: TITLE_INSTRUCTIONS,
            prompt: message,
            abortSignal,
        });

        const title = text
            .replace(/["'`*#_]/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .replace(/[.!?:;,]+$/, "")
            .slice(0, TITLE_MAX_LENGTH);

        return title || fallbackTitle(message);
    } catch {
        return fallbackTitle(message);
    }
}

/**
 * The standing prompt plus today's date, in the user's own time zone (set on
 * the request by `requireUserId`), since the model has no clock of its own.
 */
function systemInstruction() {
    const day = today();
    const weekday = day.toLocaleDateString("pt-BR", { weekday: "long", timeZone: "UTC" });

    return `${SYSTEM_PROMPT}\n\n# Today\nToday is ${weekday}, ${day.toISOString().slice(0, 10)} (YYYY-MM-DD). Resolve relative dates ("ontem", "mês passado", "dia 10") from it.`;
}

/** One server-sent event, in the frame shape `readSse` on the frontend parses. */
function sendEvent(res: Response, event: string, data: unknown) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * POST /api/ai/sendMessage
 *
 * Streams the assistant's reply as `text/event-stream`:
 *   start      { conversationId }  - first, once
 *   tool-call  { name }            - each time a tool starts, for the status line
 *   token      { text }            - reply text, in order
 *   done       { conversationId }  - the reply finished
 *   chat-error { message }         - the reply failed; nothing follows
 *
 * Without a conversationId the message starts a new conversation: it is
 * created before the reply streams, named after the message's subject, and
 * its id comes back in `start`. With one, the conversation must be the user's.
 *
 * Both sides of the exchange are stored. The user's message is saved up front;
 * the assistant's is saved as PENDING and then filled in as COMPLETED, or
 * FAILED (keeping whatever text had streamed) if the reply breaks off or the
 * client leaves. A reply stuck in PENDING means the server died mid-stream.
 *
 * Authentication, body validation and the conversation lookup all fail before
 * the stream opens, as a normal JSON error from the error handler.
 *
 * The model is shown the conversation's last HISTORY_LIMIT messages as text,
 * so follow-ups such as a "yes" to a confirmation make sense to it.
 */
aiRoutes.post("/sendmessage", async (req, res, next) => {
    let userId: string;
    let message: string;
    let conversationId: string;
    let assistantMessageId: string;
    let history: ModelMessage[];
    let isNewConversation = false;

    try {
        userId = await requireUserId(req);
        const body = parseWith(aiMessageSchema, req.body);
        message = body.message;

        await assertCanSendAiMessage(userId);

        // One transaction: no empty conversation if a message fails to save.
        const saved = await prisma.$transaction(async (tx) => {
            const now = Date.now();
            let id: string;
            let created = false;

            if (body.conversationId) {
                // updateMany is the ownership check and bumps the list order.
                const { count } = await tx.chatConversation.updateMany({
                    where: { id: body.conversationId, userId },
                    data: { updatedAt: new Date(now) },
                });
                if (count === 0) throw new NotFoundError("Conversation not found");

                id = body.conversationId;
            } else {
                // Named right away so the row is valid; the model's title
                // replaces it while the reply streams.
                const conversation = await tx.chatConversation.create({
                    data: { userId, title: fallbackTitle(message) },
                    select: { id: true },
                });

                id = conversation.id;
                created = true;
            }

            // Explicit timestamps, a millisecond apart: rows written in one
            // transaction can share a clock value, and the thread is ordered
            // by createdAt.
            await tx.chatMessage.create({
                data: {
                    conversationId: id,
                    role: "USER",
                    content: message,
                    createdAt: new Date(now),
                },
            });
            const reply = await tx.chatMessage.create({
                data: {
                    conversationId: id,
                    role: "ASSISTANT",
                    status: "PENDING",
                    content: "",
                    createdAt: new Date(now + 1),
                },
                select: { id: true },
            });

            // The latest turns, this message included. The empty reply just
            // created is left out; it is what the model is about to write.
            const recent = await tx.chatMessage.findMany({
                where: { conversationId: id, id: { not: reply.id } },
                orderBy: { createdAt: "desc" },
                take: HISTORY_LIMIT,
                select: { role: true, content: true },
            });

            return {
                conversationId: id,
                assistantMessageId: reply.id,
                created,
                history: toModelMessages(recent.reverse()),
            };
        });

        await invalidate(userId, "conversations");

        conversationId = saved.conversationId;
        assistantMessageId = saved.assistantMessageId;
        isNewConversation = saved.created;
        history = saved.history;
    } catch (error) {
        return next(error);
    }

    // Stop generating (and calling tools) once the client goes away.
    const abortController = new AbortController();
    res.on("close", () => {
        if (!res.writableFinished) abortController.abort();
    });

    res.status(200).set({
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
    });
    res.flushHeaders();

    sendEvent(res, "start", { conversationId });

    // Runs alongside the reply. A failed rename must not fail the reply, so
    // errors end here.
    const titleTask = isNewConversation
        ? generateTitle(message, abortController.signal)
              .then(async (title) => {
                  await prisma.chatConversation.update({
                      where: { id: conversationId },
                      data: { title },
                  });
                  await invalidate(userId, "conversations");
              })
              .catch((error) => console.error("[ai] naming conversation failed", error))
        : null;

    // Everything streamed so far, so a reply that breaks off keeps its text.
    let reply = "";
    let replySaved = false;

    const saveReply = async (status: "COMPLETED" | "FAILED") => {
        await prisma.chatMessage.update({
            where: { id: assistantMessageId },
            data: { content: reply, status },
        });
        replySaved = true;
        await invalidate(userId, "conversations");
    };

    try {
        const result = streamText({
            model,
            instructions: systemInstruction(),
            messages: history,
            reasoning:"low",
            tools: createTools(userId),
            stopWhen: isStepCount(MAX_STEPS),
            abortSignal: abortController.signal,
        });

        for await (const part of result.stream) {
            switch (part.type) {
                case "text-delta":
                    reply += part.text;
                    sendEvent(res, "token", { text: part.text });
                    break;
                case "tool-call":
                    sendEvent(res, "tool-call", { name: part.toolName });
                    break;
                case "error":
                    throw part.error;
            }
        }

        // Usually long finished by now; waiting makes sure the title is saved
        // before the client is told the conversation is complete.
        await titleTask;
        await saveReply("COMPLETED");

        sendEvent(res, "done", { conversationId });
    } catch (error) {
        // Failed or abandoned: keep the partial text and mark it, so the
        // thread reloads the way the client last saw it.
        if (!replySaved) {
            await saveReply("FAILED").catch((saveError) =>
                console.error("[ai] saving failed reply failed", saveError)
            );
        }

        if (!abortController.signal.aborted) {
            console.error("[ai] sendMessage failed", error);
            sendEvent(res, "chat-error", {
                message: "Não foi possível concluir a resposta.",
            });
        }
    } finally {
        res.end();
    }
});

// The user's conversations, most recently active first.
aiRoutes.get("/conversations", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        await sendCached(
            res,
            { userId, name: "conversations", variant: {}, scopes: ["conversations"] },
            async () => ({
                conversations: await prisma.chatConversation.findMany({
                    where: { userId },
                    orderBy: { updatedAt: "desc" },
                    select: { id: true, title: true, createdAt: true, updatedAt: true },
                }),
            })
        );
    } catch (error) {
        next(error);
    }
});

// One conversation's thread, oldest first. 404 when it is not the user's.
aiRoutes.get("/conversations/:id/messages", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const conversationId = parseId(req);

        await sendCached(
            res,
            { userId, name: "messages", variant: { conversationId }, scopes: ["conversations"] },
            async () => {
                const conversation = await prisma.chatConversation.findFirst({
                    where: { id: conversationId, userId },
                    select: {
                        messages: {
                            orderBy: { createdAt: "asc" },
                            select: {
                                id: true,
                                role: true,
                                content: true,
                                status: true,
                                createdAt: true,
                            },
                        },
                    },
                });

                if (!conversation) throw new NotFoundError("Conversation not found");

                return { messages: conversation.messages };
            }
        );
    } catch (error) {
        next(error);
    }
});



aiRoutes.patch("/conversations/:id", async (req,res,next)=>{
    try {
        const userId = await requireUserId(req);
        const newName = parseWith(conversationTitleSchema,req.body)
        const conversationId = parseId(req)

        const result = await prisma.$transaction(async (tx)=>{
            const existing = await prisma.chatConversation.findUnique({
            where:{
                userId: userId,
                id: conversationId
            }
        }) 
        if (!existing) {
                    throw new NotFoundError("Conversation not found");
                }
        return tx.chatConversation.update({
            where:{
                userId: userId,
                id: conversationId
            },
            data:{
                title: newName.title
            }
        })
        })

        await invalidate(userId, "conversations")
        res.status(200).json({result})
        
    } catch (error) {
        next(error)
    }
})
// Deleting a conversation also deletes its messages (ON DELETE CASCADE).
aiRoutes.delete("/conversations/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const conversationId = parseId(req);

        const { count } = await prisma.chatConversation.deleteMany({
            where: { id: conversationId, userId },
        });

        if (count === 0) throw new NotFoundError("Conversation not found");

        await invalidate(userId, "conversations");

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});
