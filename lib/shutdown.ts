import type { Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { prisma } from "./prisma";
import {redisClient} from "./redis/redis";

/** How long running requests get to finish before they are cut off. */
const DRAIN_TIMEOUT_MS = 10_000;
/** After cutting them off: time for an aborted AI reply to be saved. */
const ABORT_GRACE_MS = 1_000;

async function closeRedis() {
    if (!redisClient.isOpen) return;

    // close() waits for pending commands, which never finish while
    // disconnected.
    if (redisClient.isReady) await redisClient.close();
    else redisClient.destroy();
}

async function shutdown(server: Server, signal: string) {
    console.log(`${signal} received, shutting down...`);

    // Stop accepting, then wait for what is already running.
    const drained = new Promise<boolean>((resolve) => server.close(() => resolve(true)));
    // Repeated, so a kept-alive connection is closed as soon as its request
    // finishes rather than when its keep-alive runs out.
    const sweep = setInterval(() => server.closeIdleConnections(), 100);

    const timeout = new AbortController();
    const finished = await Promise.race([
        drained,
        sleep(DRAIN_TIMEOUT_MS, false, { signal: timeout.signal }).catch(() => true),
    ]);
    timeout.abort();
    clearInterval(sweep);

    if (!finished) {
        console.log("Closing connections still open");
        server.closeAllConnections();
        await sleep(ABORT_GRACE_MS);
    }

    await Promise.allSettled([closeRedis(), prisma.$disconnect()]);
}

/** Ctrl+C or a stop request ends the process cleanly; a second one, at once. */
export function handleShutdown(server: Server) {
    let stopping = false;

    for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.on(signal, () => {
            if (stopping) process.exit(1);
            stopping = true;

            shutdown(server, signal).then(
                () => process.exit(0),
                (error) => {
                    console.error("Shutdown failed", error);
                    process.exit(1);
                }
            );
        });
    }
}
