-- CreateEnum
CREATE TYPE "CashMovementType" AS ENUM ('CASH_IN', 'CASH_OUT');

-- CreateEnum
CREATE TYPE "CashMovementMethod" AS ENUM ('BANK', 'OWNER');

-- CreateEnum
CREATE TYPE "PublicOrderStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DENIED');

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "registerAccountId" TEXT,
ADD COLUMN     "registerId" TEXT;

-- AlterTable
ALTER TABLE "PurchasePayment" ADD COLUMN     "registerAccountId" TEXT,
ADD COLUMN     "registerId" TEXT;

-- AlterTable
ALTER TABLE "RefreshSession" ADD COLUMN     "registerId" TEXT;

-- AlterTable
ALTER TABLE "RegisterAccount" ADD COLUMN     "cashOutAtClose" DECIMAL(12,2),
ADD COLUMN     "closingBalance" DECIMAL(12,2),
ADD COLUMN     "closingBalanceOnHand" DECIMAL(12,2),
ADD COLUMN     "openingBalance" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "RegisterCashMovement" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "registerAccountId" TEXT NOT NULL,
    "type" "CashMovementType" NOT NULL,
    "method" "CashMovementMethod" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegisterCashMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicOrder" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "tableId" TEXT,
    "customerName" TEXT,
    "customerMobile" TEXT,
    "deliveryAddress" TEXT,
    "status" "PublicOrderStatus" NOT NULL DEFAULT 'PENDING',
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicOrderLine" (
    "id" TEXT NOT NULL,
    "publicOrderId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "menuItemName" TEXT NOT NULL,
    "variantId" TEXT,
    "variantName" TEXT,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,

    CONSTRAINT "PublicOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicOrderLineAddon" (
    "id" TEXT NOT NULL,
    "publicOrderLineId" TEXT NOT NULL,
    "addonId" TEXT NOT NULL,
    "addonName" TEXT NOT NULL,
    "addonPrice" DECIMAL(12,2) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,

    CONSTRAINT "PublicOrderLineAddon_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PublicOrder_restaurantId_idx" ON "PublicOrder"("restaurantId");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_registerAccountId_fkey" FOREIGN KEY ("registerAccountId") REFERENCES "RegisterAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshSession" ADD CONSTRAINT "RefreshSession_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchasePayment" ADD CONSTRAINT "PurchasePayment_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchasePayment" ADD CONSTRAINT "PurchasePayment_registerAccountId_fkey" FOREIGN KEY ("registerAccountId") REFERENCES "RegisterAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterCashMovement" ADD CONSTRAINT "RegisterCashMovement_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterCashMovement" ADD CONSTRAINT "RegisterCashMovement_registerAccountId_fkey" FOREIGN KEY ("registerAccountId") REFERENCES "RegisterAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterCashMovement" ADD CONSTRAINT "RegisterCashMovement_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicOrder" ADD CONSTRAINT "PublicOrder_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicOrder" ADD CONSTRAINT "PublicOrder_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "DiningTable"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicOrderLine" ADD CONSTRAINT "PublicOrderLine_publicOrderId_fkey" FOREIGN KEY ("publicOrderId") REFERENCES "PublicOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicOrderLineAddon" ADD CONSTRAINT "PublicOrderLineAddon_publicOrderLineId_fkey" FOREIGN KEY ("publicOrderLineId") REFERENCES "PublicOrderLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
