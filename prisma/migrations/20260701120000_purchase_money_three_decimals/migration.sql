-- AlterTable
ALTER TABLE "Purchase" ALTER COLUMN "subTotal" TYPE DECIMAL(12,3);

-- AlterTable
ALTER TABLE "PurchaseItem" ALTER COLUMN "purchasePrice" TYPE DECIMAL(12,3);
ALTER TABLE "PurchaseItem" ALTER COLUMN "sellingPrice" TYPE DECIMAL(12,3);
ALTER TABLE "PurchaseItem" ALTER COLUMN "total" TYPE DECIMAL(12,3);

-- AlterTable
ALTER TABLE "PurchasePayment" ALTER COLUMN "amount" TYPE DECIMAL(12,3);
