import { Worker } from "bullmq";
import connection from "../queues/redis";
import { createNotification } from "../../src/services/notifications/notifications";
import { findGoalsEndingInAWeek } from "../../src/services/goals/get-goals";

interface dataSchema{
  userId: string
  title: string,
  message:string,
  type: "INFO" | "TRANSACTION" | "RECURRENCE" | "GOAL"
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
// Deadlines are calendar days stored as UTC midnight.
const shortDay = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });

async function remindGoalsEndingSoon() {
  const goals = await findGoalsEndingInAWeek();

  for (const goal of goals) {
    await createNotification({
      type: "GOAL",
      title: "Meta perto do prazo",
      message: `A meta "${goal.name}" vence em 7 dias (${shortDay.format(goal.deadline)}). Faltam ${brl.format(Number(goal.remaining))}.`,
    }, goal.userId);
  }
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

    if (job.name === "goals-ending-soon") {
      await remindGoalsEndingSoon();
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
