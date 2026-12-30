import { z } from "zod";
import { createDocument } from "zod-openapi";
import { auth } from "../lib/auth";
import {
    accountResponseSchema,
    accountWireSchema,
    calendarEventResponseSchema,
    calendarEventWireSchema,
    goalDetailResponseSchema,
    goalResponseSchema,
    goalSummaryResponseSchema,
    goalWireSchema,
    notificationQuerySchema,
    notificationReadSchema,
    notificationResponseSchema,
    notificationWireSchema,
    aiMessageSchema,
    calendarMonthResponseSchema,
    calendarQuerySchema,
    categoryChartQuerySchema,
    categoryChartResponseSchema,
    conversationListResponseSchema,
    conversationMessagesResponseSchema,
    conversationRenameResponseSchema,
    conversationTitleSchema,
    dashboardQuerySchema,
    dashboardResponseSchema,
    lineChartQuerySchema,
    lineChartResponseSchema,
    transactionQuerySchema,
    transactionsPageResponseSchema,
    recurrentTransactionActiveSchema,
    recurrentTransactionMonthResponseSchema,
    recurrentTransactionResponseSchema,
    recurrentTransactionWireSchema,
    transactionResponseSchema,
    transactionWireSchema,
} from "./schemas";

// `.meta({ id })` hoists the schema into components/schemas and makes every
// use a $ref. Applied here rather than in the schema modules so the parsing
// schemas stay free of documentation concerns.
const errorSchema = z.object({ message: z.string() }).meta({ id: "Error" });

const validationErrorSchema = z
    .object({
        message: z.string(),
        issues: z.array(z.object({}).loose()),
    })
    .meta({ id: "ValidationError" });

const json = <T extends z.ZodType>(schema: T) => ({
    content: { "application/json": { schema } },
});

const unauthorized = {
    description: "No valid session cookie",
    ...json(errorSchema),
};

const badRequest = {
    description: "Request failed zod validation",
    ...json(validationErrorSchema),
};

const security = [{ sessionCookie: [] }];

/** Appended to the description of every GET served through the Redis cache. */
const CACHED =
    "Cached in Redis per user for up to 1 hour, and refreshed by any write that affects it.";

const idPath = { path: z.object({ id: z.uuid() }) };

const notFound = (description: string) => ({ description, ...json(errorSchema) });

/** A session-guarded, cached GET. */
function cachedGet({
    tag,
    summary,
    response,
    description,
    query,
    path,
    missing,
}: {
    tag: string;
    summary: string;
    response: z.ZodType;
    description?: string;
    query?: z.ZodObject;
    path?: z.ZodObject;
    /** Set when the route can answer 404. */
    missing?: string;
}) {
    return {
        tags: [tag],
        summary,
        description: description ? `${description} ${CACHED}` : CACHED,
        security,
        ...((query || path) && { requestParams: { ...(query && { query }), ...(path && { path }) } }),
        responses: {
            200: { description: "OK", ...json(response) },
            ...((query || path) && { 400: badRequest }),
            401: unauthorized,
            ...(missing && { 404: notFound(missing) }),
        },
    };
}

type Resource = {
    /** Path prefix, e.g. "/api/transactions". */
    base: string;
    tag: string;
    /** Lower-case noun used in generated summaries, e.g. "transaction". */
    noun: string;
    plural: string;
    input: z.ZodType;
    model: z.ZodType;
    /** Extra note appended to the POST/PUT 404 description. */
    notFound: string;
    /** What GET on the collection returns, when it is richer than `model`. */
    listModel?: z.ZodType;
    /** The whole body of GET on the collection, when it is not a plain array. */
    listEnvelope?: z.ZodType;
    /** Adds GET /{id}, for resources that expose a detail view. */
    detailModel?: z.ZodType;
    /** Replaces the generated GET on the collection. */
    listOperation?: object;
    /** Whether the GETs are served from the cache. */
    cached?: boolean;
};

/**
 * Emits the four CRUD operations for one resource. Every route in this API
 * has the same shape - session-guarded, zod-validated, upsert on PUT - so the
 * document is generated rather than written out three times.
 */
function crudPaths({
    base,
    tag,
    noun,
    plural,
    input,
    model,
    notFound,
    listModel,
    listEnvelope,
    detailModel,
    listOperation,
    cached,
}: Resource) {
    const notFoundResponse = { description: notFound, ...json(errorSchema) };
    const body = json(input);
    const idParam = { path: z.object({ id: z.uuid() }) };

    return {
        [base]: {
            get: listOperation ?? {
                tags: [tag],
                summary: `List the session user's ${plural}`,
                ...(cached && { description: CACHED }),
                security,
                responses: {
                    200: {
                        description: `The user's ${plural}`,
                        ...json(listEnvelope ?? z.array(listModel ?? model)),
                    },
                    401: unauthorized,
                },
            },
            post: {
                tags: [tag],
                summary: `Create a ${noun}`,
                security,
                requestBody: body,
                responses: {
                    201: { description: "Created", ...json(model) },
                    400: badRequest,
                    401: unauthorized,
                    404: notFoundResponse,
                },
            },
        },
        [`${base}/{id}`]: {
            ...(detailModel && {
                get: {
                    tags: [tag],
                    summary: `Fetch one ${noun}`,
                    ...(cached && { description: CACHED }),
                    security,
                    requestParams: idParam,
                    responses: {
                        200: { description: `The ${noun}`, ...json(detailModel) },
                        400: badRequest,
                        401: unauthorized,
                        404: notFoundResponse,
                    },
                },
            }),
            put: {
                tags: [tag],
                summary: `Create or replace a ${noun} (upsert)`,
                description:
                    "Upserts by id: 200 when an existing row was replaced, 201 when a new one was created. An id owned by another user is rejected as 404.",
                security,
                requestParams: idParam,
                requestBody: body,
                responses: {
                    200: { description: "Replaced", ...json(model) },
                    201: { description: "Created", ...json(model) },
                    400: badRequest,
                    401: unauthorized,
                    404: notFoundResponse,
                },
            },
            delete: {
                tags: [tag],
                summary: `Delete a ${noun}`,
                security,
                requestParams: idParam,
                responses: {
                    204: { description: "Deleted" },
                    400: badRequest,
                    401: unauthorized,
                    404: notFoundResponse,
                },
            },
        },
    };
}

const resources: Resource[] = [
    {
        base: "/api/transactions",
        tag: "Transactions",
        noun: "transaction",
        plural: "transactions",
        input: transactionWireSchema.meta({ id: "TransactionInput" }),
        model: transactionResponseSchema.meta({ id: "Transaction" }),
        notFound:
            "Transaction or account not found, or owned by another user",
        listOperation: cachedGet({
            tag: "Transactions",
            summary: "The transactions page: accounts, rows and totals for a period",
            description:
                "month is the last month shown and monthsBack how many. A rangeStartDate/rangeEndDate pair overrides them, and such requests are never cached.",
            query: transactionQuerySchema,
            response: transactionsPageResponseSchema.meta({ id: "TransactionsPage" }),
        }),
    },
    {
        base: "/api/accounts",
        tag: "Accounts",
        noun: "account",
        plural: "accounts",
        input: accountWireSchema.meta({ id: "AccountInput" }),
        model: accountResponseSchema.meta({ id: "Account" }),
        notFound: "Account not found, or owned by another user",
    },
    {
        base: "/api/goals",
        tag: "Goals",
        noun: "goal",
        plural: "goals",
        input: goalWireSchema.meta({ id: "GoalInput" }),
        model: goalResponseSchema.meta({ id: "Goal" }),
        notFound: "Goal not found, or owned by another user",
        // Both GETs derive the contribution schedule on top of the stored row.
        listModel: goalSummaryResponseSchema.meta({ id: "GoalSummary" }),
        detailModel: goalDetailResponseSchema.meta({ id: "GoalDetail" }),
        cached: true,
    },
    {
        base: "/api/recurrent-transactions",
        tag: "Recurrent transactions",
        noun: "recurrent transaction",
        plural: "recurrent transactions",
        input: recurrentTransactionWireSchema.meta({
            id: "RecurrentTransactionInput",
        }),
        model: recurrentTransactionResponseSchema.meta({
            id: "RecurrentTransaction",
        }),
        notFound:
            "Recurrent transaction or account not found, or owned by another user",
        listEnvelope: recurrentTransactionMonthResponseSchema.meta({
            id: "RecurrentTransactionMonth",
        }),
        detailModel: recurrentTransactionResponseSchema,
        cached: true,
    },
    {
        base: "/api/calendar/events",
        tag: "Calendar events",
        noun: "calendar event",
        plural: "calendar events",
        input: calendarEventWireSchema.meta({ id: "CalendarEventInput" }),
        model: calendarEventResponseSchema.meta({ id: "CalendarEvent" }),
        notFound: "Event not found, or owned by another user",
    },
    {
        base: "/api/notifications",
        tag: "Notifications",
        noun: "notification",
        plural: "notifications",
        input: notificationWireSchema.meta({ id: "NotificationInput" }),
        model: notificationResponseSchema.meta({ id: "Notification" }),
        notFound: "Notification not found, or owned by another user",
        listOperation: {
            tags: ["Notifications"],
            summary: "List the session user's notifications, newest first",
            security,
            requestParams: { query: notificationQuerySchema },
            responses: {
                200: { description: "OK", ...json(z.array(notificationResponseSchema)) },
                400: badRequest,
                401: unauthorized,
            },
        },
        detailModel: notificationResponseSchema,
    },
];

const conversationNotFound = "Conversation not found, or owned by another user";

/** Routes outside the CRUD shape `crudPaths` generates. */
const extraPaths = {
    "/api/notifications/read": {
        patch: {
            tags: ["Notifications"],
            summary: "Mark all of the session user's notifications as read",
            security,
            responses: { 204: { description: "Marked" }, 401: unauthorized },
        },
    },
    "/api/notifications/{id}/read": {
        patch: {
            tags: ["Notifications"],
            summary: "Mark a notification as read or unread",
            security,
            requestParams: idPath,
            requestBody: json(notificationReadSchema),
            responses: {
                200: { description: "Updated", ...json(notificationResponseSchema) },
                400: badRequest,
                401: unauthorized,
                404: notFound("Notification not found, or owned by another user"),
            },
        },
    },
    "/api/transactions/listAll": {
        get: {
            tags: ["Transactions"],
            summary: "Every transaction, newest first",
            security,
            responses: {
                200: {
                    description: "OK",
                    ...json(z.array(transactionResponseSchema)),
                },
                401: unauthorized,
            },
        },
    },
    "/api/dashboard": {
        get: cachedGet({
            tag: "Dashboard",
            summary: "First load of the dashboard",
            description:
                "Both charts on their default periods; other periods have their own endpoints.",
            query: dashboardQuerySchema,
            response: dashboardResponseSchema.meta({ id: "Dashboard" }),
        }),
    },
    "/api/dashboard/line-chart": {
        get: cachedGet({
            tag: "Dashboard",
            summary: "Income and expenses over time",
            description:
                "Without a range: the 4 months ending at month (the current one by default), or that single month when rangeType is DAILY.",
            query: lineChartQuerySchema,
            response: lineChartResponseSchema.meta({ id: "LineChart" }),
        }),
    },
    "/api/dashboard/category-chart": {
        get: cachedGet({
            tag: "Dashboard",
            summary: "Expenses by category",
            description: "Without a range: month, the current one by default.",
            query: categoryChartQuerySchema,
            response: categoryChartResponseSchema.meta({ id: "CategoryChart" }),
        }),
    },
    "/api/calendar": {
        get: cachedGet({
            tag: "Calendar",
            summary: "One month of the calendar: transactions, events and goals",
            query: calendarQuerySchema,
            response: calendarMonthResponseSchema.meta({ id: "CalendarMonth" }),
        }),
    },
    "/api/ai/sendmessage": {
        post: {
            tags: ["AI assistant"],
            summary: "Send a message and stream the reply",
            description:
                "Without conversationId a new conversation is started. The reply is a server-sent event stream: start {conversationId}, then token {text} and tool-call {name}, ending in done {conversationId} or chat-error {message}.",
            security,
            requestBody: json(aiMessageSchema),
            responses: {
                200: {
                    description: "Event stream",
                    content: { "text/event-stream": { schema: z.string() } },
                },
                400: badRequest,
                401: unauthorized,
                404: notFound(conversationNotFound),
            },
        },
    },
    "/api/ai/conversations": {
        get: cachedGet({
            tag: "AI assistant",
            summary: "List conversations, most recently active first",
            response: conversationListResponseSchema,
        }),
    },
    "/api/ai/conversations/{id}/messages": {
        get: cachedGet({
            tag: "AI assistant",
            summary: "One conversation's messages, oldest first",
            path: idPath.path,
            response: conversationMessagesResponseSchema,
            missing: conversationNotFound,
        }),
    },
    "/api/ai/conversations/{id}": {
        patch: {
            tags: ["AI assistant"],
            summary: "Rename a conversation",
            security,
            requestParams: idPath,
            requestBody: json(conversationTitleSchema),
            responses: {
                200: { description: "Renamed", ...json(conversationRenameResponseSchema) },
                400: badRequest,
                401: unauthorized,
                404: notFound(conversationNotFound),
            },
        },
        delete: {
            tags: ["AI assistant"],
            summary: "Delete a conversation and its messages",
            security,
            requestParams: idPath,
            responses: {
                204: { description: "Deleted" },
                400: badRequest,
                401: unauthorized,
                404: notFound(conversationNotFound),
            },
        },
    },
    "/api/recurrent-transactions/{id}/active": {
        patch: {
            tags: ["Recurrent transactions"],
            summary: "Pause or resume a recurrent transaction",
            description:
                "Resuming moves the generation cursor past every occurrence before today, so the period spent paused is not back-filled.",
            security,
            requestParams: { path: z.object({ id: z.uuid() }) },
            requestBody: json(recurrentTransactionActiveSchema),
            responses: {
                200: {
                    description: "The updated recurrent transaction",
                    ...json(recurrentTransactionResponseSchema),
                },
                400: badRequest,
                401: unauthorized,
                404: {
                    description: "Recurrent transaction not found, or owned by another user",
                    ...json(errorSchema),
                },
            },
        },
    },
};

/**
 * This project's routes, described from the same zod schemas the routes parse
 * with, then merged with the spec better-auth generates for /api/auth/*.
 */
export async function buildOpenApiDocument(): Promise<Record<string, unknown>> {
    const document = createDocument({
        openapi: "3.1.0",
        info: {
            title: "Finance App API",
            version: "1.0.0",
            description:
                "Financial management API. Every route outside /api/auth requires a better-auth session cookie.",
        },
        servers: [
            { url: process.env.BETTER_AUTH_URL ?? "http://localhost:5000" },
        ],
        tags: [
            { name: "Transactions", description: "Transaction CRUD" },
            { name: "Accounts", description: "Financial account CRUD" },
            { name: "Goals", description: "Savings goal CRUD" },
            {
                name: "Recurrent transactions",
                description:
                    "Monthly/annual rules that generate DEPOSIT/EXPENSE transactions as they fall due",
            },
            { name: "Calendar events", description: "Multi-day calendar event CRUD" },
            { name: "Calendar", description: "The calendar's month view" },
            { name: "Dashboard", description: "Dashboard data and charts" },
            { name: "AI assistant", description: "Chat and conversation history" },
            { name: "Auth", description: "better-auth endpoints" },
        ],
        components: {
            securitySchemes: {
                sessionCookie: {
                    type: "apiKey",
                    in: "cookie",
                    name: "better-auth.session_token",
                },
            },
        },
        paths: Object.assign({}, ...resources.map(crudPaths), extraPaths),
    });

    const authSpec = (await auth.api.generateOpenAPISchema()) as {
        paths?: Record<string, unknown>;
        components?: { schemas?: Record<string, unknown> };
    };

    // better-auth emits paths relative to its own base path.
    const authPaths = Object.fromEntries(
        Object.entries(authSpec.paths ?? {}).map(([path, item]) => [
            `/api/auth${path}`,
            item,
        ])
    );

    return {
        ...document,
        components: {
            ...document.components,
            schemas: {
                ...authSpec.components?.schemas,
                ...document.components?.schemas,
            },
        },
        paths: { ...authPaths, ...document.paths },
    };
}
