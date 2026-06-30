/*
  Warnings:

  - You are about to drop the column `tableId` on the `PublicOrder` table. All the data in the column will be lost.
  - Added the required column `saleType` to the `PublicOrder` table without a default value. This is not possible if the table is not empty.
  - Made the column `customerName` on table `PublicOrder` required. This step will fail if there are existing NULL values in that column.
  - Made the column `customerMobile` on table `PublicOrder` required. This step will fail if there are existing NULL values in that column.

*/
-- CreateEnum
CREATE TYPE "ServiceChargeType" AS ENUM ('FIXED', 'PERCENTAGE');

-- DropForeignKey
ALTER TABLE "PublicOrder" DROP CONSTRAINT "PublicOrder_tableId_fkey";

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "serviceChargeAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "serviceChargeType" "ServiceChargeType" NOT NULL DEFAULT 'PERCENTAGE',
ADD COLUMN     "serviceChargeValue" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PublicOrder" DROP COLUMN "tableId",
ADD COLUMN     "saleType" "MenuType" NOT NULL,
ALTER COLUMN "customerName" SET NOT NULL,
ALTER COLUMN "customerMobile" SET NOT NULL;

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "serviceChargeEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "serviceChargeType" "ServiceChargeType" NOT NULL DEFAULT 'PERCENTAGE',
ADD COLUMN     "serviceChargeValue" DECIMAL(12,2) NOT NULL DEFAULT 0;
