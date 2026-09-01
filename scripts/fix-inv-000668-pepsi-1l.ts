import {
  InventoryMovementKind,
  Prisma,
  PrismaClient,
} from '@prisma/client';

const prisma = new PrismaClient();

const RESTAURANT_ID = 'RUSICHCHATTI';
const INVOICE_ID = 'INV-000668';
const MENU_ITEM_NAME = 'Pepsi';
const VARIANT_NAME = '1 L';
const INVENTORY_ITEM_NAME = 'Pepsi 1L';

async function main() {
  const order = await prisma.order.findFirst({
    where: { restaurantId: RESTAURANT_ID, invoiceId: INVOICE_ID },
    include: {
      lines: {
        where: { menuItemName: { equals: MENU_ITEM_NAME, mode: 'insensitive' } },
      },
    },
  });
  if (!order) {
    throw new Error(`${INVOICE_ID} not found for ${RESTAURANT_ID}.`);
  }

  const line = order.lines.find(
    (row) => row.variantName?.trim().toLowerCase() === VARIANT_NAME.toLowerCase(),
  );
  if (!line) {
    throw new Error(`${INVOICE_ID} has no ${MENU_ITEM_NAME} ${VARIANT_NAME} line.`);
  }

  const inventoryItem = await prisma.inventoryItem.findFirst({
    where: {
      restaurantId: RESTAURANT_ID,
      name: { equals: INVENTORY_ITEM_NAME, mode: 'insensitive' },
    },
  });
  if (!inventoryItem) {
    throw new Error(`Inventory item "${INVENTORY_ITEM_NAME}" not found.`);
  }

  const existing = await prisma.inventoryMovement.findFirst({
    where: {
      restaurantId: RESTAURANT_ID,
      orderId: order.id,
      inventoryItemId: inventoryItem.id,
      kind: InventoryMovementKind.ORDER_USE,
    },
  });
  if (existing) {
    console.log(
      `Already backfilled. Movement ${existing.id} delta=${existing.quantityDelta}. Stock ${inventoryItem.currentStock}.`,
    );
    return;
  }

  const qty = new Prisma.Decimal(line.quantity.toString());
  const result = await prisma.$transaction(async (tx) => {
    const updatedStock = await tx.inventoryItem.update({
      where: { id: inventoryItem.id },
      data: { currentStock: { decrement: qty } },
      select: { currentStock: true },
    });
    const movement = await tx.inventoryMovement.create({
      data: {
        restaurantId: RESTAURANT_ID,
        inventoryItemId: inventoryItem.id,
        quantityDelta: qty.mul(-1),
        kind: InventoryMovementKind.ORDER_USE,
        description: 'used',
        orderId: order.id,
        createdAt: order.invoiceDate,
      },
    });
    return { updatedStock, movement };
  });

  console.log(`Backfilled ${INVOICE_ID} Pepsi 1L:`);
  console.log(
    `  stock ${inventoryItem.currentStock} -> ${result.updatedStock.currentStock}`,
  );
  console.log(
    `  movement ${result.movement.id} delta=${result.movement.quantityDelta}`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
