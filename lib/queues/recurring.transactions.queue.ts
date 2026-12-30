import { Queue } from "bullmq";
import connection from "./redis";
import { Router } from "express";

export const recurringTransactionQueue = new Queue(
  "recurring-transactions",
  { connection }
);

