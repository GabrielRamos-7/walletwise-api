import { recurringTransactionQueue } from "./recurring.transactions.queue";

export async function registerSchedulers() {
  await recurringTransactionQueue.upsertJobScheduler(
    "recurring-transactions",
    {
      every: 60_000, // Every minute
    },
    {
      name: "sync-recurring",
      data: {},
    }
  );
}