import "./env";
import { registerSchedulers } from "./queues/schedulers";
import notificationWorker from "./workers/notification.worker";
import transactionWorker from "./workers/recurring.transactions.worker";
import emailWorker from "./workers/email.worker";

console.log("Background workers started");

async function bootstrap() {
  await registerSchedulers();

  console.log("Background workers started");
}

bootstrap().catch(console.error);

async function shutdown() {
  console.log("Shutting down workers...");

  await Promise.all([
    notificationWorker.close(),
    transactionWorker.close(),
    emailWorker.close(),
  ]);

  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);