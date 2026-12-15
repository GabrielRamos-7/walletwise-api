import Stripe from "stripe";
import "dotenv/config";

// Shared Stripe SDK client (used by the Better Auth stripe plugin and the routes).
export const stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY!, {
    apiVersion: "2026-11-18.endive",
});
