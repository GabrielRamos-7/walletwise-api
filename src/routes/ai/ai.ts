import { Router } from "express";
import type { Response, Request } from "express";
import { parseId, parseWith, requireUserId } from "../helpers";
import { GoogleGenAI } from '@google/genai';
import "dotenv/config"  
import { prisma } from "../../../lib/prisma";
import {
    aiMessageSchema,
    conversationParamSchema,
    conversationTitleSchema,
} from "../../schemas/ai";
import { NotFoundError, ValidationError } from "../../errors";
import { interactionTools } from "./tools/tool-declarations";
import { toolExecutors } from "./tools/tool-executors";
import { todayIso } from "./tools/tool-helpers";
import { SYSTEM_PROMPT } from "./system-prompt";

export const aiRoutes = Router();


/** A tool round is one model turn that asks for tools; this stops a runaway loop. */
const MAX_TOOL_ROUNDS = 5;

type PendingCall = {
    id: string;
    name: string;
    /** `arguments` as it arrived on step.start - often empty when streamed. */
    initialArgs: Record<string, unknown>;
    /** JSON text accumulated from `arguments_delta` events. */
    rawArgs: string;
};

type FunctionResultStep = {
    type: "function_result";
    call_id: string;
    name: string;
    result: string;
    is_error?: boolean;
};

/** Runs one requested tool. A failure becomes an error result the model can
 *  read and explain, rather than aborting the whole response. */
async function runTool(call: PendingCall, userId: string): Promise<FunctionResultStep> {
    const base = { type: "function_result" as const, call_id: call.id, name: call.name };

    try {
        const executor = toolExecutors[call.name];
        if (!executor) throw new Error(`Unknown tool: ${call.name}`);

        const args = call.rawArgs ? JSON.parse(call.rawArgs) : call.initialArgs;
        return { ...base, result: JSON.stringify(await executor(args, userId)) };
    } catch (error) {
        return {
            ...base,
            is_error: true,
            result: JSON.stringify({
                error: error instanceof Error ? error.message : "Tool failed",
                // A ValidationError's message is just "Invalid request"; the
                // fields that failed are what lets the model correct itself.
                ...(error instanceof ValidationError && { issues: error.issues }),
            }),
        };
    }
}

/**
 * A list title from the first message: whitespace collapsed, trailing ?!.
 * dropped, cut at a word boundary to 40 characters, first letter capitalised.
 * The frontend applies the same rule to its optimistic entry.
 */
function conversationTitle(message: string) {
    let title = message.replace(/\s+/g, " ").trim().replace(/[?!.]+$/, "");
    if (title.length > 40) {
        title = title.slice(0, 40);
        const lastSpace = title.lastIndexOf(" ");
        if (lastSpace > 20) title = title.slice(0, lastSpace);
        title += "…";
    }
    return title.charAt(0).toUpperCase() + title.slice(1);
}

/** Rebuilt per request: the model has no clock, and "yesterday" needs one. */
function systemInstruction() {
    return `${SYSTEM_PROMPT}\n\nToday is ${todayIso()} (YYYY-MM-DD).`
}

function sendEvent(
    res: Response,
    event: string,      
    data: unknown
) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
}

aiRoutes.post("/sendMessage", async (req, res, next) => {
    
    const userId = await requireUserId(req);    
    const {message, conversationId} = parseWith(aiMessageSchema, req.body);
    let conversation;
    if (conversationId) {
  // Continue an existing conversation.

  conversation = await prisma.chatConversation.findFirst({
            where: {
            id: conversationId,
            userId,
            },
        });

        if (!conversation) {
            res.status(404).json({
            message: "Conversation not found",
            });
            return;
        }

        await prisma.chatMessage.create({
            data: {
            conversationId: conversation.id,
            role: "USER",
            content: message,
            },
        });
        } else {
            // Start a new conversation.
            conversation = await prisma.chatConversation.create({
                data: {
                    userId,
                    title: conversationTitle(message),
                    messages:{
                        create: {
                            role: "USER",
                            content: message,
                        }
                    }
                }
            })
        }
    

    const assistantMessage = await prisma.chatMessage.create({
        data: {
            conversationId: conversation.id,
            role: "ASSISTANT",
            content: "",
            status: "PENDING",
        },
    });

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    sendEvent(res, "start", {
        conversationId: conversation.id,
        messageId: assistantMessage.id,
    });

    let fullText = "";
    let latestInteractionId = conversation.lastInteractionId;

    const gemini = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY!,
    });
    try {
        let input: string | FunctionResultStep[] = message;
        let previousInteractionId = conversation.lastInteractionId ?? undefined;

        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
            const stream = await gemini.interactions.create({
                model: "gemini-3.8-flash",
                input,
                system_instruction: systemInstruction(),
                tools: interactionTools,
                previous_interaction_id: previousInteractionId,
                stream: true,
                store: true,
            });

            // Keyed by step index, which is what the argument deltas refer to.
            const calls = new Map<number, PendingCall>();

            for await (const event of stream) {
                if (event.event_type === "interaction.created") {
                    latestInteractionId = event.interaction.id;
                }

                if (
                    event.event_type === "step.start" &&
                    event.step.type === "function_call"
                ) {
                    calls.set(event.index, {
                        id: event.step.id,
                        name: event.step.name,
                        initialArgs: event.step.arguments,
                        rawArgs: "",
                    });
                }

                if (
                    event.event_type === "step.delta" &&
                    event.delta.type === "arguments_delta"
                ) {
                    const call = calls.get(event.index);
                    if (call) call.rawArgs += event.delta.arguments ?? "";
                }

                if (
                    event.event_type === "step.delta" &&
                    event.delta.type === "text"
                ) {
                    const chunk = event.delta.text;
                    fullText += chunk;

                    sendEvent(res, "token", { text: chunk });
                }

                if (event.event_type === "interaction.completed") {
                    latestInteractionId = event.interaction.id;
                }

                if (event.event_type === "error") {
                    throw new Error("Gemini interaction failed");
                }
            }

            // No tool requested: the text streamed above is the answer.
            if (calls.size === 0) break;

            // Run the tools, then continue the same interaction with their results.
            input = await Promise.all(
                [...calls.values()].map(async (call) => {
                    sendEvent(res, "tool-call", { name: call.name });
                    return runTool(call, userId);
                }),
            );
            previousInteractionId = latestInteractionId ?? undefined;
        }

        // Persist the complete response and interaction ID.
        await prisma.$transaction([
            prisma.chatMessage.update({
                where: { id: assistantMessage.id },
                data: {
                    content: fullText,
                    status: "COMPLETED",
                },
            }),
            prisma.chatConversation.update({
                where: { id: conversation.id },
                data: {
                    lastInteractionId: latestInteractionId,
                },
            }),
        ]);

        sendEvent(res, "done", {
            messageId: assistantMessage.id,
        });

        res.end();
    } catch (error) {
         await prisma.chatMessage.update({
            where: { id: assistantMessage.id },
            data: {
                content: fullText,
                status: "FAILED",
            },
        }).catch(() => undefined);

        if (!res.writableEnded) {
            sendEvent(res, "chat-error", {
                message: "Unable to complete the response.",
            });
            res.end();
    }
    next(error);

}})


aiRoutes.get("/conversations", async (req,res,next)=>{
    try {
        const userId = await requireUserId(req);  
    
        const result = await prisma.chatConversation.findMany({
            where: { userId },
            // lastInteractionId is Gemini's internal pointer; clients have no use for it.
            select: {
                id: true,
                title: true,
                createdAt: true,
                updatedAt: true,
            },
            orderBy: { updatedAt: "desc" },
        })
        res.json({conversations: result})
    } catch (error) {
        next(error)
    }
})


aiRoutes.get("/:id/messages", async (req,res,next)=>{
   try {
        const userId = await requireUserId(req);
        const conversationId = req.params.id

        
        const conversation = await prisma.chatConversation.findFirst({
            where: { id: conversationId, userId },
            select: { id: true },
        })
        if (!conversation) throw new NotFoundError("Conversation not found")

        const result = await prisma.chatMessage.findMany({
            where: { conversationId: conversation.id },
            orderBy: { createdAt: "asc" },
        })
        res.json({messages: result})
   } catch (error) {
    next(error)
   }
})


aiRoutes.patch("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const { id } = parseWith(conversationParamSchema, req.params);
        const { title } = parseWith(conversationTitleSchema, req.body);

        // Scoped by userId, so a foreign conversation reads as missing.
        const { count } = await prisma.chatConversation.updateMany({
            where: { id, userId },
            data: { title },
        })
        if (count === 0) throw new NotFoundError("Conversation not found")

        res.json(await prisma.chatConversation.findUniqueOrThrow({
            where: { id },
            select: { id: true, title: true, createdAt: true, updatedAt: true },
        }))
    } catch (error) {
        next(error)
    }
})


aiRoutes.delete("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const { id } = parseWith(conversationParamSchema, req.params);

        // Messages go with it (onDelete: Cascade).
        const { count } = await prisma.chatConversation.deleteMany({
            where: { id, userId },
        })
        if (count === 0) throw new NotFoundError("Conversation not found")

        res.status(204).send()
    } catch (error) {
        next(error)
    }
})

