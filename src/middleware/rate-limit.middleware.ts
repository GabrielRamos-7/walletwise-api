import type { Request, Response, NextFunction } from "express";
import { RateLimiterRes } from "rate-limiter-flexible";
import { apiLimiter } from "../../lib/redis/rate-limiters";
import { redisClient } from "../../lib/redis/redis";
import { requireUserId } from "../routes/helpers";

/**
 * Limits requests per user (falls back to the client IP when there is no
 * session, so unauthenticated floods are limited too). Budget: see apiLimiter.
 *
 * Fails open: if Redis is down or errors, the request goes through rather
 * than taking the API down with it.
 */
export async function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    // node-redis would queue the command and hang the request while offline.
    if (!redisClient.isReady) return next();

    let key: string;
    try {
        key = `user:${await requireUserId(req)}`;
    } catch {
        key = `ip:${req.ip ?? "unknown"}`;
    }

    try {
        const result = await apiLimiter.consume(key);
        setHeaders(res, apiLimiter.points, result);
        next();
    } catch (error) {
        if (error instanceof RateLimiterRes) {
            setHeaders(res, apiLimiter.points, error);
            res.set("Retry-After", String(Math.ceil(error.msBeforeNext / 1000)));
            res.status(429).json({ message: "Too many requests. Try again shortly." });
            return;
        }

        console.error("Rate limiter error", error);
        next();
    }
}

function setHeaders(res: Response, limit: number, result: RateLimiterRes) {
    res.set({
        "RateLimit-Limit": String(limit),
        "RateLimit-Remaining": String(result.remainingPoints),
        "RateLimit-Reset": String(Math.ceil(result.msBeforeNext / 1000)),
    });
}
