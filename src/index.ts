import express from "express";
import { toNodeHandler } from "better-auth/node";
import { auth } from "../lib/auth";
import { timeZoneScope } from "../lib/dates";
import cors from "cors"
import "dotenv/config"
import { apiReference } from "@scalar/express-api-reference";
import { transactionsRoutes } from "./routes/transactions/transactions";
import { accountsRoutes } from "./routes/accounts/accounts";
import { goalsRoutes } from "./routes/goals/goals";
import { errorHandler } from "./middleware/errorHandler";
import { rateLimitMiddleware } from "./middleware/rate-limit.middleware";
import { buildOpenApiDocument } from "./openapi";
import { dashboardRoute } from "./routes/dashboard/dashboard";
import { calendarRouter } from "./routes/calendar/calendar";
import { recurrentTransactionsRoutes } from "./routes/recurrent-transactions/recurrent-transactions";
import { aiRoutes } from "./routes/ai/ai";
import { planRoutes } from "./routes/plan/plan";
import { handleShutdown } from "../lib/shutdown";



const app = express();


//Cors
app.use(
  cors({
    origin: process.env.FRONTEND_URL,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], // Specify allowed HTTP methods
    credentials: true,
  })
);


// Auth
// Express 5 (path-to-regexp v8) requires a named wildcard: a bare "*" throws.
app.all("/api/auth/*splat", toNodeHandler(auth));

// Mount express json middleware after Better Auth handler
// or only apply it to routes that don't interact with Better Auth
app.use(express.json());


// Docs
// Scalar's built-in client sends real, same-origin requests, so on a deployed
if (process.env.NODE_ENV !== "production") {
  const openApiDocument = buildOpenApiDocument();

  app.get("/openapi.json", async (_req, res, next) => {
    try {
      res.json(await openApiDocument);
    } catch (error) {
      next(error);
    }
  });

  app.use("/docs", apiReference({ theme: "kepler", url: "/openapi.json" }));
}


//Routes
// After express.json(): body parsing resumes from stream callbacks, which
// would drop a scope opened before it.
app.use(timeZoneScope);
app.use("/api", rateLimitMiddleware);
app.use("/api/transactions", transactionsRoutes);
app.use("/api/accounts", accountsRoutes);
app.use("/api/goals", goalsRoutes);
app.use("/api/dashboard", dashboardRoute)
app.use("/api/calendar", calendarRouter)
app.use("/api/recurrent-transactions", recurrentTransactionsRoutes)
app.use("/api/ai", aiRoutes)
app.use("/api/plan", planRoutes)


// Error Middleware
app.use(errorHandler);

const PORT = process.env.PORT
const server = app.listen(PORT, () => {
    console.log(`App listening on port: ${PORT}...`);
});

handleShutdown(server);
