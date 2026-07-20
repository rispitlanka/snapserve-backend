-- CreateTable
CREATE TABLE "CashierNote" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "title" TEXT,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashierNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashierNote_createdByUserId_createdAt_idx" ON "CashierNote"("createdByUserId", "createdAt");

-- CreateIndex
CREATE INDEX "CashierNote_restaurantId_createdByUserId_idx" ON "CashierNote"("restaurantId", "createdByUserId");

-- AddForeignKey
ALTER TABLE "CashierNote" ADD CONSTRAINT "CashierNote_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashierNote" ADD CONSTRAINT "CashierNote_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
