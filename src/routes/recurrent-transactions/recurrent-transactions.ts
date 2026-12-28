import { Router } from "express";
import {
    recurrentTransactionActiveSchema,
    recurrentTransactionBodySchema,
    recurrentTransactionCreateSchema,
} from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import {
    createRecurrentTransaction,
    deleteRecurrentTransaction,
    getRecurrentTransactionById,
    listRecurrentTransactions,
    setRecurrentTransactionActive,
    upsertRecurrentTransaction,
} from "../../services/recurrent-transactions/recurrent-transactions";
import { syncRecurrentTransactions } from "../../services/recurrent-transactions/sync";
import { sendCached } from "../../services/shared/cache";
import { today } from "../../../lib/dates";

export const recurrentTransactionsRoutes = Router();

recurrentTransactionsRoutes.get("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        // Before the lookup: a recurrence falling due invalidates the entry.
        await syncRecurrentTransactions(userId);
        await sendCached(
            res,
            { userId, name: "recurrences", variant: { day: today() }, scopes: ["recurrent", "tx"] },
            () => listRecurrentTransactions(userId)
        );
    } catch (error) {
        next(error);
    }
});

recurrentTransactionsRoutes.get("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        await syncRecurrentTransactions(userId, id);
        await sendCached(
            res,
            { userId, name: "recurrence", variant: { id, day: today() }, scopes: ["recurrent", "tx"] },
            () => getRecurrentTransactionById(id, userId)
        );
    } catch (error) {
        next(error);
    }
});

recurrentTransactionsRoutes.post("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const body = parseWith(recurrentTransactionCreateSchema, req.body);

        res.status(201).json(await createRecurrentTransaction(body, userId));
    } catch (error) {
        next(error);
    }
});

recurrentTransactionsRoutes.put("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const body = parseWith(recurrentTransactionBodySchema, req.body);

        const { recurrentTransaction, created } = await upsertRecurrentTransaction(
            id,
            body,
            userId
        );

        res.status(created ? 201 : 200).json(recurrentTransaction);
    } catch (error) {
        next(error);
    }
});

// Pause / resume. Its own route rather than a PUT field, because resuming
// also moves the generation cursor - it is an action, not a stored value.
recurrentTransactionsRoutes.patch("/:id/active", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const { active } = parseWith(recurrentTransactionActiveSchema, req.body);

        res.json(await setRecurrentTransactionActive(id, active, userId));
    } catch (error) {
        next(error);
    }
});

recurrentTransactionsRoutes.delete("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        await deleteRecurrentTransaction(id, userId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});
