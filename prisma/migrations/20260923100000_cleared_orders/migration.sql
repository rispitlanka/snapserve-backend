-- CreateTable
CREATE TABLE "clearedOrders" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "orderId" TEXT,
    "invoiceId" TEXT,
    "saleType" "MenuType" NOT NULL DEFAULT 'DINEIN',
    "tableId" TEXT,
    "tableName" TEXT,
    "waiterUserId" TEXT,
    "waiterName" TEXT,
    "customerId" TEXT,
    "customerName" TEXT,
    "customerMobile" TEXT,
    "cashierUserId" TEXT NOT NULL,
    "cashierName" TEXT NOT NULL,
    "registerId" TEXT,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "remarks" TEXT,
    "clearedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clearedOrders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clearedOrderLines" (
    "id" TEXT NOT NULL,
    "clearedOrderId" TEXT NOT NULL,
    "menuItemName" TEXT NOT NULL,
    "variantName" TEXT,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "addonSummary" TEXT,

    CONSTRAINT "clearedOrderLines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clearedOrders_restaurantId_clearedAt_idx" ON "clearedOrders"("restaurantId", "clearedAt");

-- CreateIndex
CREATE INDEX "clearedOrderLines_clearedOrderId_idx" ON "clearedOrderLines"("clearedOrderId");

-- AddForeignKey
ALTER TABLE "clearedOrders" ADD CONSTRAINT "clearedOrders_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clearedOrders" ADD CONSTRAINT "clearedOrders_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clearedOrderLines" ADD CONSTRAINT "clearedOrderLines_clearedOrderId_fkey" FOREIGN KEY ("clearedOrderId") REFERENCES "clearedOrders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
