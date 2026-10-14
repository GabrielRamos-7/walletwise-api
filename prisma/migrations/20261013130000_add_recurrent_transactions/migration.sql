-- CreateEnum
CREATE TYPE "RecurrenceFrequency" AS ENUM ('MONTHLY', 'ANNUALLY');

-- AlterTable
ALTER TABLE "RecurrentTransaction" ADD COLUMN     "dayOfMonth" INTEGER NOT NULL,
ADD COLUMN     "lastGeneratedDate" TIMESTAMP(3),
DROP COLUMN "frequency",
ADD COLUMN     "frequency" "RecurrenceFrequency" NOT NULL;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "recurrentTransactionId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_recurrentTransactionId_date_key" ON "Transaction"("recurrentTransactionId", "date");

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_recurrentTransactionId_fkey" FOREIGN KEY ("recurrentTransactionId") REFERENCES "RecurrentTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

