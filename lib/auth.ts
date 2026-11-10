import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { openAPI } from "better-auth/plugins";
import { z } from "zod";
import { prisma } from "./prisma";
import { DEFAULT_TIME_ZONE, isTimeZone } from "./dates";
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