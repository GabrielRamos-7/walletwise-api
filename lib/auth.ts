import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP, openAPI } from "better-auth/plugins";
import { stripe } from "@better-auth/stripe";
import { z } from "zod";
import type Stripe from "stripe";
import { stripeClient } from "./stripe";
export type { Stripe };
import { prisma } from "./prisma";
import { DEFAULT_TIME_ZONE, isTimeZone } from "./dates";
import { sendEmail } from "./email";
import { passwordResetCodeEmail, signUpAttemptEmail, verificationCodeEmail } from "./email-templates";
import { TRUSTED_PROXIES } from "./trusted-proxies";
import { checkPasswordPolicy, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password-policy";
import "dotenv/config"

// Endpoints that create or change a password, and the body field holding it.
const PASSWORD_FIELD_BY_PATH: Record<string, "password" | "newPassword"> = {
    "/sign-up/email": "password",
    "/email-otp/reset-password": "password",
    "/reset-password": "newPassword",
    "/change-password": "newPassword",
};

/** How long a verification or reset code works, in seconds. */
const OTP_EXPIRES_IN = 600;

export const auth = betterAuth({
    // The auth endpoints are merged into this project's own OpenAPI document
    // and served at /docs, so the plugin's built-in reference page is off.
    rateLimit: {
        window: 10, // time window in seconds
        max: 100, // max requests in the window
        enabled: true
    },
    advanced: {
        // Without it a header with two addresses is ignored, and everyone
        // shares one rate limit.
        ipAddress: { trustedProxies: TRUSTED_PROXIES },
    },
    plugins: [
        openAPI({ disableDefaultReference: true }),
        // Email verification and password reset both use a 6-digit code
        // (the reset design asks for a code, not a link).
        emailOTP({
            otpLength: 6,
            expiresIn: OTP_EXPIRES_IN,
            allowedAttempts: 5,
            storeOTP: "hashed",
            disableSignUp: true,
            overrideDefaultEmailVerification: true,
            async sendVerificationOTP({ email, otp, type }) {
                const template =
                    type === "email-verification" ? verificationCodeEmail(otp)
                    : type === "forget-password" ? passwordResetCodeEmail(otp)
                    : null;
                // Not awaited, so response time doesn't reveal whether the account exists.
                if (template) void sendEmail({ to: email, ...template }, { expiresInSeconds: OTP_EXPIRES_IN });
            },
        }),
        stripe({
            stripeClient,
            stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
            createCustomerOnSignUp: true,
            subscription: {
                enabled: true,
                plans: [
                    {
                        name: "pro",
                        priceId: process.env.STRIPE_PREMIUM_PLAN_PRICE_ID!,
                    },
                ],
            },
        }),
    ],
    // Only the OTP verification and reset flows are used; passwordless
    // sign-in and email change stay off.
    disabledPaths: [
        "/sign-in/email-otp",
        "/email-otp/request-email-change",
        "/email-otp/change-email",
    ],
    trustedOrigins: [process.env.FRONTEND_URL as string],
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: true,
        minPasswordLength: PASSWORD_MIN_LENGTH,
        maxPasswordLength: PASSWORD_MAX_LENGTH,
        // The "password reset" screen tells the user other sessions were ended.
        revokeSessionsOnPasswordReset: true,
        async onExistingUserSignUp({ user }) {
            void sendEmail({ to: user.email, ...signUpAttemptEmail() });
        },
    },
    emailVerification: {
        // An unverified sign-in gets a fresh code, and verifying signs the user in.
        sendOnSignIn: true,
        autoSignInAfterVerification: true,
    },
    hooks: {
        before: createAuthMiddleware(async (ctx): Promise<void> => {
            const field = PASSWORD_FIELD_BY_PATH[ctx.path];
            if (!field) return;

            const password: unknown = ctx.body?.[field];
            if (typeof password !== "string") return;

            const policyError = checkPasswordPolicy(password);
            if (policyError) {
                throw APIError.from("BAD_REQUEST", { code: "PASSWORD_TOO_WEAK", message: policyError });
            }

            if (ctx.path === "/email-otp/reset-password") {
                await rejectReusedPassword(ctx, password);
            }
        }),
    },
    socialProviders: {
        google: {
            prompt: "select_account",
            clientId: process.env.GOOGLE_CLIENT_ID as string,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET as string
        }
    },
    database: prismaAdapter(prisma, {
        provider: "postgresql", // or "mysql", "postgresql", ...etc
    }),
    user: {
        additionalFields: {
            // Returned with every session, so each request knows the user's
            // "today"; the frontend sets it from the browser via updateUser.
            timeZone: {
                type: "string",
                required: false,
                defaultValue: DEFAULT_TIME_ZONE,
                input: true,
                validator: {
                    input: z.string().refine(isTimeZone, "Not an IANA time zone"),
                },
            },
        },
    },
});

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * Rejects a reset that sets the current password again. The code is checked
 * first (counting a wrong one as an attempt), otherwise this endpoint would
 * tell anyone whether a guessed password is the account's current one.
 */
async function rejectReusedPassword(ctx: HookContext, password: string): Promise<void> {
    const email = String(ctx.body?.email ?? "").toLowerCase();
    const otp = String(ctx.body?.otp ?? "");

    await auth.api.checkVerificationOTP({ body: { email, otp, type: "forget-password" } });

    const found = await ctx.context.internalAdapter.findUserByEmail(email);
    if (!found) return;

    const account = await ctx.context.internalAdapter.findCredentialAccount(found.user.id);
    if (!account?.password) return;

    if (await ctx.context.password.verify({ hash: account.password, password })) {
        throw APIError.from("BAD_REQUEST", {
            code: "PASSWORD_REUSED",
            message: "A nova senha deve ser diferente da atual.",
        });
    }
}
