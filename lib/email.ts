import { Resend } from "resend";
import "dotenv/config"
import { emailQueue, type EmailJob } from "./queues/email.queue";
import connection from "./queues/redis";

export type Email = {
    to: string;
    subject: string;
    html: string;
    text: string;
};

// Without a key (local dev) emails are printed instead of sent, so the
// verification and reset codes can be read from the API console.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.EMAIL_FROM ?? "Wallet Wise <onboarding@resend.dev>";

/** Sends now. Throws on failure, so the email worker can retry. */
export async function deliverEmail(email: Email): Promise<void> {
    if (!resend) {
        console.info(`[email] to: ${email.to}\n[email] subject: ${email.subject}\n${email.text}`);
        return;
    }

    const { error } = await resend.emails.send({ from: FROM, ...email });
    if (error) throw new Error(`${error.name}: ${error.message}`);
}

/**
 * Queues an email for the worker. Never throws: auth callers fire this without
 * awaiting it. Without Redis it is sent from here instead, so sign-up and
 * password reset keep working.
 *
 * `expiresInSeconds` is for emails that are useless late, such as codes.
 */
export async function sendEmail(email: Email, { expiresInSeconds }: { expiresInSeconds?: number } = {}): Promise<void> {
    const job: EmailJob = {
        email,
        ...(expiresInSeconds && { expiresAt: Date.now() + expiresInSeconds * 1000 }),
    };

    try {
        // While disconnected, ioredis would hold the command until Redis is back.
        if (connection.status === "ready") {
            await emailQueue.add("send", job);
            return;
        }
    } catch (error) {
        console.error(`[email] could not queue email to ${email.to}:`, error);
    }

    try {
        await deliverEmail(email);
    } catch (error) {
        // The subject is left out: for code emails it contains the code.
        console.error(`[email] failed to send to ${email.to}:`, error);
    }
}
