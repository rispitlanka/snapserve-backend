import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const MOVEMENT_ID = process.argv[2];

async function main() {
  if (!MOVEMENT_ID) {
    throw new Error(
      'Usage: ts-node scripts/rollback-inventory-movement.ts <movement-id>',
    );
  }

  const movement = await prisma.inventoryMovement.findUnique({
    where: { id: MOVEMENT_ID },
    include: {
      inventoryItem: { select: { id: true, name: true, currentStock: true } },
      order: { select: { id: true, invoiceId: true, status: true } },
    },
  });

  if (!movement) {
    throw new Error(`Inventory movement not found: ${MOVEMENT_ID}`);
  }

  const reverseDelta = new Prisma.Decimal(movement.quantityDelta.toString()).mul(
    -1,
  );
  const beforeStock = movement.inventoryItem.currentStock;

  console.log('Rolling back inventory movement:');
  console.log(`  movementId: ${movement.id}`);
  console.log(`  kind: ${movement.kind}`);
  console.log(`  description: ${movement.description}`);
  console.log(`  item: ${movement.inventoryItem.name} (${movement.inventoryItemId})`);
  console.log(`  quantityDelta: ${movement.quantityDelta}`);
  console.log(`  stock before: ${beforeStock}`);
  console.log(`  stock after: ${beforeStock} + ${reverseDelta}`);

  if (movement.order) {
    console.log(
      `  linked order: ${movement.order.id} (${movement.order.invoiceId}, ${movement.order.status})`,
    );
  }

  await prisma.$transaction([
    prisma.inventoryItem.update({
      where: { id: movement.inventoryItemId },
      data: { currentStock: { increment: reverseDelta } },
    }),
    prisma.inventoryMovement.delete({ where: { id: MOVEMENT_ID } }),
  ]);

  const item = await prisma.inventoryItem.findUnique({
    where: { id: movement.inventoryItemId },
    select: { name: true, currentStock: true },
  });

  console.log(
    `Done. ${item?.name} stock is now ${item?.currentStock}. Movement ${MOVEMENT_ID} deleted.`,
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
