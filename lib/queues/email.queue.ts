import { Queue } from "bullmq";
import connection from "./redis";
import type { Email } from "../email";

export type EmailJob = {
  email: Email;
  /** Epoch ms after which the email is no longer worth sending. */
  expiresAt?: number;
};

export const emailQueue = new Queue<EmailJob>("emails", {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 },
    // Jobs carry verification and reset codes, so none is kept once done.
    removeOnComplete: true,
    removeOnFail: true,
  },
});
