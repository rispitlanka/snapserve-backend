import {
  InventoryMovementKind,
  Prisma,
  PrismaClient,
} from '@prisma/client';

const prisma = new PrismaClient();

const RESTAURANT_ID = 'RUSICHCHATTI';
const INVOICE_IDS = ['INV-000589', 'INV-000592'];
const MENU_ITEM_NAME = 'Pepsi';
const INVENTORY_ITEM_NAME = 'Pepsi 1L';

async function main() {
  const inventoryItem = await prisma.inventoryItem.findFirst({
    where: {
      restaurantId: RESTAURANT_ID,
      name: { equals: INVENTORY_ITEM_NAME, mode: 'insensitive' },
    },
  });
  if (!inventoryItem) {
    throw new Error(`Inventory item "${INVENTORY_ITEM_NAME}" not found.`);
  }

  let stockBefore = new Prisma.Decimal(inventoryItem.currentStock.toString());

  for (const invoiceId of INVOICE_IDS) {
    const order = await prisma.order.findFirst({
      where: { restaurantId: RESTAURANT_ID, invoiceId },
      include: {
        lines: {
          where: { menuItemName: { equals: MENU_ITEM_NAME, mode: 'insensitive' } },
        },
      },
    });
    if (!order) {
      throw new Error(`${invoiceId} not found for ${RESTAURANT_ID}.`);
    }

    const line = order.lines.find(
      (row) => row.variantName?.trim().toLowerCase() === '1 l',
    );
    if (!line) {
      throw new Error(`${invoiceId} has no ${MENU_ITEM_NAME} 1 L line.`);
    }

    const existingMovement = await prisma.inventoryMovement.findFirst({
      where: {
        restaurantId: RESTAURANT_ID,
        orderId: order.id,
        inventoryItemId: inventoryItem.id,
        kind: InventoryMovementKind.ORDER_USE,
      },
    });
    if (existingMovement) {
      console.log(
        `${invoiceId}: already has Pepsi 1L movement ${existingMovement.id} (${existingMovement.quantityDelta}). Skipped.`,
      );
      continue;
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

    console.log(
      `${invoiceId}: Pepsi 1L ${stockBefore} -> ${result.updatedStock.currentStock} (movement ${result.movement.id}, delta=${result.movement.quantityDelta})`,
    );
    stockBefore = new Prisma.Decimal(result.updatedStock.currentStock.toString());
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
