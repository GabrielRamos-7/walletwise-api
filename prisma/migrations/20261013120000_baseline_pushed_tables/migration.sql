-- Baseline for objects the deployed database received through `prisma db push`
-- rather than a migration. It is marked as applied there with
-- `prisma migrate resolve --applied`, so it only ever runs on a fresh database.

-- AlterEnum
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'RECURRENT_DEPOSIT';
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'RECURRENT_EXPENSE';

-- CreateTable
CREATE TABLE "RecurrentTransaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "TransactionType" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "category" "TransactionCategory" NOT NULL,
    "paymentMethod" "PaymentMethod" NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "frequency" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecurrentTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_event" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "calendar_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecurrentTransaction_userId_idx" ON "RecurrentTransaction"("userId");

-- CreateIndex
CREATE INDEX "RecurrentTransaction_accountId_idx" ON "RecurrentTransaction"("accountId");

-- CreateIndex
CREATE INDEX "calendar_event_userId_idx" ON "calendar_event"("userId");

-- AddForeignKey
ALTER TABLE "RecurrentTransaction" ADD CONSTRAINT "RecurrentTransaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "financial_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurrentTransaction" ADD CONSTRAINT "RecurrentTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_event" ADD CONSTRAINT "calendar_event_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
