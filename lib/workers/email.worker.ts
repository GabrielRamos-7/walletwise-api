import { Worker } from "bullmq";
import connection from "../queues/redis";
import type { EmailJob } from "../queues/email.queue";
import { deliverEmail } from "../email";

// Nothing here logs the subject or body: they contain the codes.
const emailWorker = new Worker<EmailJob>(
  "emails",
  async (job) => {
    const { email, expiresAt } = job.data;

    if (expiresAt && Date.now() > expiresAt) {
      console.log(`Email job ${job.id} expired, not sent`);
      return;
    }

    await deliverEmail(email);
  },
  {
    connection,
    concurrency: 5,
  }
);

emailWorker.on("completed", (job) => {
  console.log(`Email job ${job.id} completed (${job.data.email.to})`);
});

emailWorker.on("failed", (job, error) => {
  console.error(`Email job ${job?.id} failed (${job?.data.email.to}):`, error.message);
});

export default emailWorker;
