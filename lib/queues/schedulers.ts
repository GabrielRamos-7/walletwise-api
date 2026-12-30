import { notificationQueue } from "./notification.queue";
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

  await notificationQueue.upsertJobScheduler(
    "goals-ending-soon",
    {
      pattern: "0 9 * * *", // Daily at 09:00
      tz: "America/Sao_Paulo",
    },
    {
      name: "goals-ending-soon",
      data: {},
    }
  );
}