-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN "deliveryEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Restaurant" ADD COLUMN "deliveryLat" DOUBLE PRECISION;
ALTER TABLE "Restaurant" ADD COLUMN "deliveryLng" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "DeliveryZone" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "deliveryAmount" DECIMAL(12,2) NOT NULL,
    "points" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryZone_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryZone_restaurantId_name_key" ON "DeliveryZone"("restaurantId", "name");

-- CreateIndex
CREATE INDEX "DeliveryZone_restaurantId_idx" ON "DeliveryZone"("restaurantId");

-- AddForeignKey
ALTER TABLE "DeliveryZone" ADD CONSTRAINT "DeliveryZone_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "PublicOrder" ADD COLUMN "deliveryLat" DOUBLE PRECISION;
ALTER TABLE "PublicOrder" ADD COLUMN "deliveryLng" DOUBLE PRECISION;
ALTER TABLE "PublicOrder" ADD COLUMN "deliveryAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "PublicOrder" ADD COLUMN "deliveryZoneId" TEXT;

-- AddForeignKey
ALTER TABLE "PublicOrder" ADD CONSTRAINT "PublicOrder_deliveryZoneId_fkey" FOREIGN KEY ("deliveryZoneId") REFERENCES "DeliveryZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;
