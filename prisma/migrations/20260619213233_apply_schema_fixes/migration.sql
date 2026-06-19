/*
  Warnings:

  - A unique constraint covering the columns `[restaurantId,sku]` on the table `AssetItem` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[restaurantId,sku]` on the table `InventoryItem` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[restaurantId,sku]` on the table `MenuItem` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[restaurantId,invoiceId]` on the table `Order` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "PrintSettingType" AS ENUM ('KOT', 'BILL');

-- DropIndex
DROP INDEX "Order_invoiceId_key";

-- AlterTable
ALTER TABLE "AssetItem" ADD COLUMN     "sku" TEXT;

-- AlterTable
ALTER TABLE "InventoryItem" ADD COLUMN     "sku" TEXT;

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN     "sku" TEXT;

-- CreateTable
CREATE TABLE "PrintSetting" (
    "restaurantId" TEXT NOT NULL,
    "type" "PrintSettingType" NOT NULL,
    "settings" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrintSetting_pkey" PRIMARY KEY ("restaurantId","type")
);

-- CreateTable
CREATE TABLE "MenuItemVariantIngredient" (
    "id" TEXT NOT NULL,
    "menuItemVariantId" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "quantity" DECIMAL(12,4) NOT NULL,
    "unit" "InventoryUnit" NOT NULL,

    CONSTRAINT "MenuItemVariantIngredient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MenuItemVariantIngredient_menuItemVariantId_inventoryItemId_key" ON "MenuItemVariantIngredient"("menuItemVariantId", "inventoryItemId");

-- CreateIndex
CREATE UNIQUE INDEX "AssetItem_restaurantId_sku_key" ON "AssetItem"("restaurantId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryItem_restaurantId_sku_key" ON "InventoryItem"("restaurantId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "MenuItem_restaurantId_sku_key" ON "MenuItem"("restaurantId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "Order_restaurantId_invoiceId_key" ON "Order"("restaurantId", "invoiceId");

-- AddForeignKey
ALTER TABLE "PrintSetting" ADD CONSTRAINT "PrintSetting_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuItemVariantIngredient" ADD CONSTRAINT "MenuItemVariantIngredient_menuItemVariantId_fkey" FOREIGN KEY ("menuItemVariantId") REFERENCES "MenuItemVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuItemVariantIngredient" ADD CONSTRAINT "MenuItemVariantIngredient_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
