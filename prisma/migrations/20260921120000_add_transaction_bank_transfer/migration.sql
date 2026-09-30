-- The two enum values already exist on the deployed database, which was pushed
-- ahead of this migration. IF NOT EXISTS keeps that database applying cleanly
-- while still creating them on a fresh one.
ALTER TYPE "public"."TransactionType" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER';
ALTER TYPE "public"."TransactionCategory" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER';

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "receivingAccountId" TEXT;

-- CreateIndex
CREATE INDEX "Transaction_receivingAccountId_idx" ON "Transaction"("receivingAccountId");

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_receivingAccountId_fkey" FOREIGN KEY ("receivingAccountId") REFERENCES "financial_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
