import {
  InventoryMovementKind,
  Prisma,
  PrismaClient,
} from '@prisma/client';

const prisma = new PrismaClient();

const RESTAURANT_ID = 'RUSICHCHATTI';
const INVOICE_ID = 'INV-000591';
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

  const line = order.lines[0];
  if (!line) {
    throw new Error(`${INVOICE_ID} has no ${MENU_ITEM_NAME} line.`);
  }

  const menuItem = await prisma.menuItem.findFirst({
    where: { id: line.menuItemId, restaurantId: RESTAURANT_ID },
    include: {
      variants: { include: { variant: true } },
    },
  });
  if (!menuItem) {
    throw new Error(`Menu item ${line.menuItemId} not found.`);
  }

  const matchingVariant = menuItem.variants.find(
    (row) => row.variant.name.trim().toLowerCase() === VARIANT_NAME.toLowerCase(),
  );
  if (!matchingVariant) {
    throw new Error(`${MENU_ITEM_NAME} has no "${VARIANT_NAME}" variant.`);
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

  const existingMovement = await prisma.inventoryMovement.findFirst({
    where: {
      restaurantId: RESTAURANT_ID,
      orderId: order.id,
      inventoryItemId: inventoryItem.id,
      kind: InventoryMovementKind.ORDER_USE,
    },
  });

  const qty = new Prisma.Decimal(line.quantity.toString());
  const lineAlreadyFixed =
    line.variantId === matchingVariant.id && line.variantName === matchingVariant.variant.name;

  if (lineAlreadyFixed && existingMovement) {
    console.log('Already fixed. Nothing to do.');
    console.log(`  line ${line.id}: ${line.variantName} (${line.variantId})`);
    console.log(
      `  movement ${existingMovement.id}: ${existingMovement.quantityDelta} ${inventoryItem.name}`,
    );
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const updatedLine = lineAlreadyFixed
      ? line
      : await tx.orderLine.update({
          where: { id: line.id },
          data: {
            variantId: matchingVariant.id,
            variantName: matchingVariant.variant.name,
          },
        });

    if (existingMovement) {
      return {
        updatedLine,
        movement: existingMovement,
        stockAfter: inventoryItem.currentStock,
      };
    }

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

    return {
      updatedLine,
      movement,
      stockAfter: updatedStock.currentStock,
    };
  });

  console.log(`Fixed ${INVOICE_ID} ${MENU_ITEM_NAME}:`);
  console.log(`  orderLineId: ${result.updatedLine.id}`);
  console.log(
    `  variant: ${result.updatedLine.variantName} (${result.updatedLine.variantId})`,
  );
  console.log(
    `  inventory: ${inventoryItem.name} ${inventoryItem.currentStock} -> ${result.stockAfter}`,
  );
  console.log(
    `  movement: ${result.movement.id} delta=${result.movement.quantityDelta}`,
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
