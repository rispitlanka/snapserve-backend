-- CreateEnum
CREATE TYPE "DefaultBillPrintType" AS ENUM ('HARDCOPY', 'SOFTCOPY', 'ASK_EVERY_TIME');

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN "defaultBillPrintType" "DefaultBillPrintType" NOT NULL DEFAULT 'HARDCOPY';

