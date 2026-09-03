import { PrismaClient } from "@generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import "dotenv/config";

const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
});

// Single client for the whole process: tsx --watch re-imports modules on
// reload, and a client per module would leak a connection pool each time.
export const prisma = new PrismaClient({ adapter });
