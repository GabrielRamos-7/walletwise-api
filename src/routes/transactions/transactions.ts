import { Router } from "express";
import { transactionBodySchema, transactionQuerySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import {
    createTransaction,
    deleteTransaction,
    listTransactions,
    upsertTransaction,
} from "../../controllers/transactions/transactions";
import { getTransactionsQuery } from "../../controllers/transactions/get-transactions-query";
export const transactionsRoutes = Router();
import redisClient from "../../../lib/redis";

transactionsRoutes.get('/', async (req,res,next)=>{
    try {
        const userId = await requireUserId(req);
        const query = parseWith(transactionQuerySchema,req.query)
        const result = await getTransactionsQuery(query,userId)
        res.json(result)
    } catch (error) {
        next(error)
    }
})


transactionsRoutes.get("/listAll", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);

        res.json(await listTransactions(userId));
    } catch (error) {
        next(error);
    }
});

transactionsRoutes.post("/", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const body = parseWith(transactionBodySchema, req.body);

        res.status(201).json(await createTransaction(body, userId));
    } catch (error) {
        next(error);
    }
});

transactionsRoutes.put("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);
        const body = parseWith(transactionBodySchema, req.body);

        const { transaction, created } = await upsertTransaction(
            id,
            body,
            userId
        );

        res.status(created ? 201 : 200).json(transaction);
    } catch (error) {
        next(error);
    }
});

transactionsRoutes.delete("/:id", async (req, res, next) => {
    try {
        const userId = await requireUserId(req);
        const id = parseId(req);

        await deleteTransaction(id, userId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
});



