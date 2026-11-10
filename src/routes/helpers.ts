import type { Request } from "express";
import { fromNodeHeaders } from "better-auth/node";
import type { z } from "zod";
import { auth } from "../../lib/auth";
import { setRequestTimeZone } from "../../lib/dates";
import { UnauthorizedError, ValidationError } from "../errors";
import { idParamSchema } from "../schemas";

/**
 * Resolves the session, or rejects the request. Also hands the user's time
 * zone to the request scope, so `today()` is their day from here on.
 */
export async function requireUserId(req: Request): Promise<string> {
    const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
    });

    if (!session) throw new UnauthorizedError();

    setRequestTimeZone(session.user.timeZone);

    return session.user.id;
}

/** Parses with a schema, turning a zod failure into a 400 the error handler
 *  knows how to render. */
export function parseWith<T extends z.ZodType>(
    schema: T,
    data: unknown
): z.infer<T> {
    const result = schema.safeParse(data);
    if (!result.success) throw new ValidationError(result.error.issues);
    return result.data;
}

export function parseId(req: Request): string {
    return parseWith(idParamSchema, req.params).id;
}
