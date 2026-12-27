import { Decimal } from "@prisma/client/runtime/index-browser";
import { prisma } from "../../../lib/prisma";
import { parseIsoDay, utcDay } from "../../../lib/dates";
import type { Transaction } from "@generated/prisma/browser";
import { listAccounts } from "../accounts/accounts";
import { syncRecurrentTransactions } from "../recurrent-transactions/sync";
import redisClient from "../../../lib/redis";

type input = {
    month: string,
    financialAccountName?: string | undefined,
    monthsBack: number,
    rangeStartDate?: string | undefined,
    rangeEndDate?: string | undefined
}

export async function getTransactionsQuery(query: input, userId:string){


    const {month,financialAccountName,monthsBack,rangeStartDate,rangeEndDate} = query
    const [year, monthNumber] = month.split("-").map(Number) as [number, number]

    let startDate = utcDay(year, monthNumber - monthsBack, 1)
    let endDate = utcDay(year, monthNumber, 1)
    if (rangeStartDate && rangeEndDate){
        startDate = parseIsoDay(rangeStartDate)
        endDate = parseIsoDay(rangeEndDate, 1)
    }

    const previousStartDate = utcDay(year, monthNumber -2, 1)
    const previousEndDate = utcDay(year,monthNumber - 1, 1)

   
    const comparesToPreviousMonth =
        !rangeStartDate && !rangeEndDate && monthsBack === 1

    // Recurrences that fell due since the last visit become rows first, so
    // they show up in this very response.
    await syncRecurrentTransactions(userId)

    const [accounts, transactions, previousTransactions] = await Promise.all([
        listAccounts(userId),
        prisma.transaction.findMany({
        where: {
            userId,
            date:{
                gte: startDate,
                lt: endDate
            },
            ...(financialAccountName && {
                account:{
                    name: financialAccountName
                }
            }) 
        },
       
        orderBy:{date: "desc"}
    }),
        comparesToPreviousMonth
            ? prisma.transaction.findMany({
                where: {
                    userId,
                    date:{
                        gte:previousStartDate,
                        lt: previousEndDate
                    },
                    ...(financialAccountName && {
                        account:{
                            name:financialAccountName
                        }
                    })
                },
                orderBy: {
                    date: "desc"
                }
            })
            : Promise.resolve([] as Transaction[])

    ])
    



    const getSummary = (transactions: Transaction[]) =>{
        let expenses = new Decimal(0)
        let earnings = new Decimal(0)

        transactions.forEach((transaction: Transaction)=>{
        if (transaction.type === "DEPOSIT") {
            earnings = earnings.add(transaction.amount)
        }
        else if (transaction.type === "EXPENSE" || transaction.type ==="INVESTMENT"){
            expenses = expenses.add(transaction.amount)
        }
    })
    const total = new Decimal(earnings.minus(expenses))
    return {earnings,expenses,total}
    }
    const {earnings: earnings,expenses: expenses,total: total} = getSummary(transactions)
    const {earnings: previousEarnings,expenses: previousExpenses,total: previousTotal} = getSummary(previousTransactions)


    /**
     * `null` rather than zero whenever the change is undefined: either there is
     * no baseline period, or the baseline is zero and the ratio would divide by
     * zero. Zero would read as "no change", which is a different claim.
     */
    const percentChange = (current: Decimal, previous: Decimal) =>
        previous.isZero() ? null : current.minus(previous).dividedBy(previous)

    let earningsChange: Decimal | null = null
    let expensesChange: Decimal | null = null
    let totalChange: Decimal | null = null

    if (comparesToPreviousMonth && previousTransactions.length) {
        earningsChange = percentChange(earnings, previousEarnings)
        expensesChange = percentChange(expenses, previousExpenses)
        totalChange = percentChange(total, previousTotal)
    }


    const result = {
        accounts: accounts.map(account =>({
            id: account.id,
            name: account.name,
            type: account.type,
            institution: account.institution
        })),
        // `amount` is always positive; `type` is what gives it a direction, so
        // the client needs it to render an inflow differently from an outflow.
        transactions: transactions.map(transaction =>({
            id: transaction.id,
            accountId: transaction.accountId,
            receivingAccountId: transaction.receivingAccountId,
            name: transaction.name,
            type: transaction.type,
            amount: transaction.amount,
            category: transaction.category,
            paymentMethod: transaction.paymentMethod,
            date: transaction.date,
            recurrentTransactionId: transaction.recurrentTransactionId
        })),
        summary: {
            earnings,
            expenses,
            total,
            earningsChange,
            expensesChange,
            totalChange
        }
    }


    return result


}