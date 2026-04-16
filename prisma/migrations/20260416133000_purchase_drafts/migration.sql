-- CreateTable
CREATE TABLE "PurchaseDraft" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "restaurantAdminId" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseDraft_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "PurchaseDraft" ADD CONSTRAINT "PurchaseDraft_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseDraft" ADD CONSTRAINT "PurchaseDraft_restaurantAdminId_fkey" FOREIGN KEY ("restaurantAdminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
