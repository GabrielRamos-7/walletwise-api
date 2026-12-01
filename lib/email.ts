import { Resend } from "resend";
import "dotenv/config"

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

/** Never throws: auth callers fire this without awaiting it, so a failed send is only logged. */
export async function sendEmail(email: Email): Promise<void> {
    if (!resend) {
        console.info(`[email] to: ${email.to}\n[email] subject: ${email.subject}\n${email.text}`);
        return;
    }

    try {
        const { error } = await resend.emails.send({ from: FROM, ...email });
        if (error) console.error(`[email] failed to send "${email.subject}" to ${email.to}:`, error);
    } catch (error) {
        console.error(`[email] failed to send "${email.subject}" to ${email.to}:`, error);
    }
}
