import { Router } from "express";
import { accountBodySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import {
    createAccount,
    deleteAccount,
    listAccounts,
    upsertAccount,
} from "../../controllers/accounts/accounts";
import { syncRecurrentTransactions } from "../../controllers/recurrent-transactions/sync";

export const accountsRoutes = Router();

accountsRoutes.get("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        // Balances include due recurrences, so those are generated first.
        await syncRecurrentTransactions(userId);

        res.json(await listAccounts(userId));
    } catch (error) {
        next(error);
    }
});

accountsRoutes.post("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const body = parseWith(accountBodySchema, req.body);

        res.status(201).json(await createAccount(body, userId));
    } catch (error) {
        next(error);
    }
});

accountsRoutes.put("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const body = parseWith(accountBodySchema, req.body);

        const { account, created } = await upsertAccount(id, body, userId);

        res.status(created ? 201 : 200).json(account);
    } catch (error) {
        next(error);
    }
});

accountsRoutes.delete("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        await deleteAccount(id, userId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});
