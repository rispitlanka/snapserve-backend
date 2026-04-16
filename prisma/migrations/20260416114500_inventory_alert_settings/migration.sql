-- AlterTable
ALTER TABLE "InventoryItem"
ADD COLUMN "alertEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "minStock" DECIMAL(14,4);
