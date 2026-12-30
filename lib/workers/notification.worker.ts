import { Worker } from "bullmq";
import connection from "../queues/redis";
import { createNotification } from "../../src/services/notifications/notifications";

interface dataSchema{
  userId: string
  title: string,
  message:string,
  type: "INFO" | "TRANSACTION" | "RECURRENCE" | "GOAL"
}

const notificationWorker = new Worker(
  "notifications",
  async (job) => {
    console.log("Processing:", job.name);
    console.log("Data:", job.data);
    if (job.name === "transaction-created") {
      // One job is one notification.
      const { userId, title, message, type }: dataSchema = job.data;
      await createNotification({ title, message, type }, userId);
    }
  },
  {
    connection,
    concurrency: 5,
  }
  
);

notificationWorker.on("completed", (job) => {
  console.log(`Job ${job.id} completed`);
});

notificationWorker.on("failed", (job, error) => {
  console.error(`Job ${job?.id} failed:`, error);
});

export default notificationWorker
