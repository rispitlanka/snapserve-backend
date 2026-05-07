-- CreateTable
CREATE TABLE "RegisterAccount" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "registerId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "openedByUserId" TEXT NOT NULL,
    "closedByUserId" TEXT,

    CONSTRAINT "RegisterAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RegisterAccount_restaurantId_registerId_closedAt_idx" ON "RegisterAccount"("restaurantId", "registerId", "closedAt");

-- AddForeignKey
ALTER TABLE "RegisterAccount" ADD CONSTRAINT "RegisterAccount_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterAccount" ADD CONSTRAINT "RegisterAccount_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterAccount" ADD CONSTRAINT "RegisterAccount_openedByUserId_fkey" FOREIGN KEY ("openedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterAccount" ADD CONSTRAINT "RegisterAccount_closedByUserId_fkey" FOREIGN KEY ("closedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "registerAccountId" TEXT;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_registerAccountId_fkey" FOREIGN KEY ("registerAccountId") REFERENCES "RegisterAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
