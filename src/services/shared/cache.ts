import { createHash, randomUUID } from "node:crypto";
import type { Response } from "express";
import {redisClient} from "../../../lib/redis/redis";

/**
 * Per-user cache of GET response bodies.
 *
 * Every entry depends on one or more scopes, and its key carries each scope's
 * current version. Invalidating replaces the version, so old entries are simply
 * never read again (they expire by TTL) - no SCAN or DEL, and a slow read that
 * started before a write stores its result under a key nobody asks for.
 *
 * The cache is an optimisation only: with Redis down or failing, every read
 * goes to the database.
 */

const ENTRY_TTL_SECONDS = 60 * 60;
/** Longer than any entry's, so a version outlives what was stored under it. */
const VERSION_TTL_SECONDS = 24 * 60 * 60;

/** A dependency of a cached read. `all` is implied by every one of them. */
export type Scope =
    | "all"
    | "accounts"
    | "tx"
    | `tx:${string}`
    | "recurrent"
    | "goals"
    | "events"
    | "conversations";

/** The scope of one calendar month's transactions, from a stored date. */
export function monthScope(date: Date): Scope {
    return `tx:${date.toISOString().slice(0, 7)}`;
}

/** Everything a write to transactions on these dates makes stale. */
export function transactionScopes(dates: Date[]): Scope[] {
    return ["tx", ...new Set(dates.map(monthScope))];
}

const versionKey = (userId: string, scope: Scope) => `cache:${userId}:v:${scope}`;

/** Call after the write has committed, never inside its transaction. */
export async function invalidate(userId: string, ...scopes: Scope[]) {
    // Without this, node-redis queues the commands and the request hangs
    // until the connection is back.
    if (!redisClient.isReady) return;

    try {
        const batch = redisClient.multi();
        for (const scope of scopes) {
            batch.setEx(versionKey(userId, scope), VERSION_TTL_SECONDS, randomUUID());
        }
        await batch.exec();
    } catch (error) {
        console.error("[cache] invalidation failed", error);
    }
}

/**
 * A scope never written, or whose version was evicted, gets a fresh random one:
 * falling back to a fixed value could bring an old entry back to life.
 */
async function readVersions(keys: string[]) {
    const found = await redisClient.mGet(keys);
    const missing = keys.filter((_, index) => found[index] === null);
    if (!missing.length) return found;

    const batch = redisClient.multi();
    for (const key of missing) {
        batch.set(key, randomUUID(), {
            condition: "NX",
            expiration: { type: "EX", value: VERSION_TTL_SECONDS },
        });
    }
    await batch.exec();

    return redisClient.mGet(keys);
}

type CacheOptions = {
    userId: string;
    /** Which read this is, e.g. "dashboard". */
    name: string;
    /** Everything besides the user that changes the response. */
    variant: unknown;
    scopes: Scope[];
};

/** The entry's current key and body, or null when the cache is unavailable. */
async function lookup({ userId, name, variant, scopes }: CacheOptions) {
    if (!redisClient.isReady) return null;

    try {
        const versions = await readVersions(
            (["all", ...scopes] as Scope[]).map((scope) => versionKey(userId, scope))
        );
        const hash = createHash("sha1")
            .update(JSON.stringify([variant, versions]))
            .digest("hex");
        const key = `cache:${userId}:${name}:${hash}`;

        return { key, body: await redisClient.get(key) };
    } catch (error) {
        console.error("[cache] read failed", error);
        return null;
    }
}

/**
 * Responds with the cached body, or computes it, stores it and responds. Errors
 * thrown by `compute` (a 404, say) pass through and are not cached.
 */
export async function sendCached(
    res: Response,
    options: CacheOptions,
    compute: () => Promise<unknown>
) {
    const entry = await lookup(options);

    if (entry?.body != null) {
        res.type("application/json").send(entry.body);
        return;
    }

    const body = JSON.stringify(await compute());

    if (entry) {
        // Not awaited: the response need not wait for the cache to fill.
        redisClient
            .setEx(entry.key, ENTRY_TTL_SECONDS, body)
            .catch((error) => console.error("[cache] write failed", error));
    }

    res.type("application/json").send(body);
}
