// Writes the auth emails to tmp/emails/*.html so their design can be checked
// in a browser: npx tsx scripts/preview-emails.ts
import { mkdir, writeFile } from "node:fs/promises";
import { passwordResetCodeEmail, signUpAttemptEmail, verificationCodeEmail } from "../lib/email-templates";

const outDir = new URL("../tmp/emails/", import.meta.url);
const templates = {
    "verification-code": verificationCodeEmail("482913"),
    "password-reset-code": passwordResetCodeEmail("482913"),
    "sign-up-attempt": signUpAttemptEmail(),
};

await mkdir(outDir, { recursive: true });
for (const [name, template] of Object.entries(templates)) {
    await writeFile(new URL(`${name}.html`, outDir), template.html);
    console.log(`tmp/emails/${name}.html — ${template.subject}`);
}
