import { Queue } from "bullmq";
import connection from "./redis";
import { Router } from "express";

export const notificationQueue = new Queue(
  "notifications",
  { connection }
);

