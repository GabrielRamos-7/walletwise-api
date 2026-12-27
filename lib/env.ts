import "dotenv/config"
import {z} from "zod"

const envSchema = z.object({
    DATABASE_URL: z.string(),
    BETTER_AUTH_SECRET: z.string().min(1),
    BETTER_AUTH_URL: z.string(),
    FRONTEND_URL: z.string(),
    GEMINI_API_KEY: z.string().min(1),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
    RESEND_API_KEY: z.string().min(1),
    EMAIL_FROM: z.string(),
})
export const env = envSchema.parse(process.env)