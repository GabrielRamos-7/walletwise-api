import express from "express";
import { toNodeHandler } from "better-auth/node";
import { auth } from "../lib/auth";
import cors from "cors"
import "dotenv/config"
import { transactionsRoutes } from "./routes/transactions";
import { errorHandler } from "./middleware/errorHandler";

const app = express();


//Cors
app.use(
  cors({
    origin: process.env.FRONTEND_URL, 
    methods: ["GET", "POST", "PUT", "DELETE"], // Specify allowed HTTP methods
    credentials: true, 
  })
);


// Auth
// Express 5 (path-to-regexp v8) requires a named wildcard: a bare "*" throws.
app.all("/api/auth/*splat", toNodeHandler(auth));

// Mount express json middleware after Better Auth handler
// or only apply it to routes that don't interact with Better Auth
app.use(express.json());


//Routes
app.use("/api/transactions", transactionsRoutes);


// Error Middleware
app.use(errorHandler);

const PORT = process.env.PORT
app.listen(PORT, () => {
    console.log(`App listening on port: ${PORT}...`);
});