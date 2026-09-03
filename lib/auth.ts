import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { openAPI } from "better-auth/plugins";
import { prisma } from "./prisma";
import "dotenv/config"

export const auth = betterAuth({
    // The auth endpoints are merged into this project's own OpenAPI document
    // and served at /docs, so the plugin's built-in reference page is off.
    plugins: [openAPI({ disableDefaultReference: true })],
    trustedOrigins: [process.env.FRONTEND_URL as string],
    emailAndPassword: {
    enabled: true,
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
});