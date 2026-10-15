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
} from "../../controllers/recurrent-transactions/recurrent-transactions";

export const recurrentTransactionsRoutes = Router();

recurrentTransactionsRoutes.get("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        res.json(await listRecurrentTransactions(userId));
    } catch (error) {
        next(error);
    }
});

recurrentTransactionsRoutes.get("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        res.json(await getRecurrentTransactionById(id, userId));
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
