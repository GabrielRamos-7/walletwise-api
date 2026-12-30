import type { RequestHandler } from "express";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** Refuses requests that don't come from this machine. */
export const localOnly: RequestHandler = (req, res, next) => {
    // The socket's address: `req.ip` can be taken from a header behind a proxy.
    if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) {
        res.status(403).json({ message: "Forbidden" });
        return;
    }

    next();
};
