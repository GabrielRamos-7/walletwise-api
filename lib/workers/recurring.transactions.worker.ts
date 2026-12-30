import { Worker } from "bullmq";
import connection from "../queues/redis";
import { syncRecurrentTransactions } from "../../src/services/recurrent-transactions/sync";


const transactionWorker = new Worker(
  "recurring-transactions",
  async (job) => {
    console.log("Processing:", job.name);
    console.log("Data:", job.data);

    if (job.name === "sync-recurring") {
        await syncRecurrentTransactions()
    }
  },
  {
    connection,
    concurrency: 5,
  }
);

transactionWorker.on("completed", (job) => {
  console.log(`Job ${job.id} completed`);
});

transactionWorker.on("failed", (job, error) => {
  console.error(`Job ${job?.id} failed:`, error);
});

export default transactionWorker
