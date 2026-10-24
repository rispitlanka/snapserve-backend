-- Kept separate from the enum migration: Postgres cannot use a newly added
-- enum value inside the same transaction that added it.

-- Remove duplicate cleared snapshots of the same order (keep the earliest).
DELETE FROM "clearedOrders" c
USING "clearedOrders" d
WHERE c."orderId" IS NOT NULL
  AND c."orderId" = d."orderId"
  AND (c."clearedAt", c."id") > (d."clearedAt", d."id");

-- Free tables still held by orders that were cleared but never paid.
UPDATE "DiningTable" t
SET "isOccupied" = false, "occupiedOrderId" = NULL
FROM "Order" o
WHERE t."occupiedOrderId" = o."id"
  AND o."status" = 'OPEN'
  AND o."paymentStatus" = 'PENDING'
  AND EXISTS (SELECT 1 FROM "clearedOrders" c WHERE c."orderId" = o."id");

-- Move those orders to the CLEARED status.
UPDATE "Order" o
SET "status" = 'CLEARED'
WHERE o."status" = 'OPEN'
  AND o."paymentStatus" = 'PENDING'
  AND EXISTS (SELECT 1 FROM "clearedOrders" c WHERE c."orderId" = o."id");

-- CreateIndex
CREATE UNIQUE INDEX "clearedOrders_orderId_restaurantId_key" ON "clearedOrders"("orderId", "restaurantId");
