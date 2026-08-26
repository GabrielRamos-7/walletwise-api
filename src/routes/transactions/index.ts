import { Router } from "express";

export const transactionsRoutes = Router();

transactionsRoutes.get("/", (_req, res) => {
    res.status(501).json({ message: "Not implemented" });
});

transactionsRoutes.get("/:id", (_req, res) => {
    res.status(501).json({ message: "Not implemented" });
});

transactionsRoutes.post("/", (_req, res) => {
    res.status(501).json({ message: "Not implemented" });
});

transactionsRoutes.put("/:id", (_req, res) => {
    res.status(501).json({ message: "Not implemented" });
});

transactionsRoutes.delete("/:id", (_req, res) => {
    res.status(501).json({ message: "Not implemented" });
});
