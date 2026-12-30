import "dotenv/config"
import { z } from "zod"

const required = z.string().min(1)

/** An origin is compared exactly by CORS, so a trailing slash breaks it. */
const origin = z.url().refine((value) => !value.endsWith("/"), "must not end with a slash")

/**
 * Checked on startup by the API and the worker, so a missing variable stops
 * the process there instead of failing on the first request that needs it.
 */
const envSchema = z.object({
    NODE_ENV: z.string().optional(),
    PORT: required,
    DATABASE_URL: required,
    REDIS_URL: required,
    BETTER_AUTH_SECRET: required,
    BETTER_AUTH_URL: origin,
    FRONTEND_URL: origin,
    GEMINI_API_KEY: required,
    GOOGLE_CLIENT_ID: required,
    GOOGLE_CLIENT_SECRET: required,
    // Optional in development, where emails are printed instead of sent.
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    STRIPE_SECRET_KEY: required,
    STRIPE_WEBHOOK_SECRET: required,
    STRIPE_PREMIUM_PLAN_PRICE_ID: required,
}).superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return

    for (const name of ["RESEND_API_KEY", "EMAIL_FROM"] as const) {
        if (!env[name]) ctx.addIssue({ code: "custom", path: [name], message: "required in production" })
    }
})

const result = envSchema.safeParse(process.env)

if (!result.success) {
    // Names and reasons only, never values.
    console.error(`Invalid environment variables:\n${z.prettifyError(result.error)}`)
    process.exit(1)
}

export const env = result.data
