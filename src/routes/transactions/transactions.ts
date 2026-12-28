import { Router } from "express";
import { transactionBodySchema, transactionQuerySchema } from "../../schemas";
import { parseId, parseWith, requireUserId } from "../helpers";
import {
    createTransaction,
    deleteTransaction,
    listTransactions,
    upsertTransaction,
} from "../../services/transactions/transactions";
import { getTransactionsQuery } from "../../services/transactions/transactions-page";
export const transactionsRoutes = Router();
import { monthScope, sendCached, type Scope } from "../../services/shared/cache";
import { syncRecurrentTransactions } from "../../services/recurrent-transactions/sync";
import { utcDay } from "../../../lib/dates";

transactionsRoutes.get('/', async (req,res,next)=>{
    try {
        const userId = await requireUserId(req);
        const query = parseWith(transactionQuerySchema,req.query)
        const load = () => getTransactionsQuery(query, userId)

        // Arbitrary ranges are too varied to be worth keeping.
        if (query.rangeStartDate) {
            res.json(await load())
            return
        }

        const { month, monthsBack, financialAccountName } = query
        let scopes: Scope[] = ["accounts", "tx"]
        if (monthsBack === 1) {
            // The month view compares against the month before it.
            const [year, monthNumber] = month.split("-").map(Number) as [number, number]
            scopes = [
                "accounts",
                monthScope(utcDay(year, monthNumber - 1, 1)),
                monthScope(utcDay(year, monthNumber - 2, 1)),
            ]
        }

        // Before the lookup: a recurrence falling due invalidates the entry.
        await syncRecurrentTransactions(userId)
        await sendCached(
            res,
            { userId, name: "transactions", variant: { month, monthsBack, financialAccountName }, scopes },
            load
        )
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



