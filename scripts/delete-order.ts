import {
  CustomerLoyaltyTxnType,
  InventoryMovementKind,
  OrderStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';

const prisma = new PrismaClient();

const ORDER_ID = process.argv[2] ?? 'cmr1qwhdm009wp712gokskx7b';

async function main() {
  console.log(`Reversing and deleting order: ${ORDER_ID}`);

  const order = await prisma.order.findUnique({
    where: { id: ORDER_ID },
    include: {
      lines: { include: { addons: true } },
      payments: true,
      refunds: true,
      extraCharges: true,
      inventoryMovements: true,
      loyaltyTransactions: true,
      auditEvents: true,
    },
  });

  if (!order) {
    throw new Error(`Order not found: ${ORDER_ID}`);
  }

  console.log('Order summary:');
  console.log(`  invoiceId: ${order.invoiceId}`);
  console.log(`  restaurantId: ${order.restaurantId}`);
  console.log(`  status: ${order.status}`);
  console.log(`  totalAmount: ${order.totalAmount}`);
  console.log(`  lines: ${order.lines.length}`);
  console.log(`  payments: ${order.payments.length}`);
  console.log(`  refunds: ${order.refunds.length}`);
  console.log(`  inventoryMovements: ${order.inventoryMovements.length}`);
  console.log(`  loyaltyTransactions: ${order.loyaltyTransactions.length}`);
  console.log(`  auditEvents: ${order.auditEvents.length}`);

  const ops: Prisma.PrismaPromise<unknown>[] = [];

  for (const movement of order.inventoryMovements) {
    const reverseDelta = new Prisma.Decimal(movement.quantityDelta.toString()).mul(
      -1,
    );
    if (reverseDelta.isZero()) {
      continue;
    }
    ops.push(
      prisma.inventoryItem.update({
        where: { id: movement.inventoryItemId },
        data: { currentStock: { increment: reverseDelta } },
      }),
    );
    console.log(
      `  inventory reverse: item=${movement.inventoryItemId} kind=${movement.kind} delta=${movement.quantityDelta} -> stock ${reverseDelta.gt(0) ? '+' : ''}${reverseDelta}`,
    );
  }

  if (order.customerId && order.status !== OrderStatus.VOIDED) {
    const used = new Prisma.Decimal(order.loyaltyPointsUsed.toString());
    const earned = new Prisma.Decimal(order.loyaltyPointsEarned.toString());
    const netRestore = used.sub(earned);
    if (!netRestore.isZero()) {
      if (netRestore.gt(0)) {
        ops.push(
          prisma.customer.update({
            where: { id: order.customerId },
            data: { loyaltyPoints: { increment: netRestore } },
          }),
        );
      } else {
        ops.push(
          prisma.customer.update({
            where: { id: order.customerId },
            data: { loyaltyPoints: { decrement: netRestore.mul(-1) } },
          }),
        );
      }
      console.log(
        `  loyalty reverse: customer=${order.customerId} net=${netRestore}`,
      );
    }
  } else if (order.customerId && order.status === OrderStatus.VOIDED) {
    console.log('  loyalty: order voided — customer balance already adjusted');
  }

  ops.push(
    prisma.diningTable.updateMany({
      where: { occupiedOrderId: ORDER_ID },
      data: { isOccupied: false, occupiedOrderId: null },
    }),
  );

  ops.push(
    prisma.inventoryMovement.deleteMany({ where: { orderId: ORDER_ID } }),
  );
  ops.push(
    prisma.customerLoyaltyTransaction.deleteMany({
      where: { orderId: ORDER_ID },
    }),
  );
  ops.push(prisma.order.delete({ where: { id: ORDER_ID } }));

  await prisma.$transaction(ops);

  const stillExists = await prisma.order.findUnique({
    where: { id: ORDER_ID },
    select: { id: true },
  });
  if (stillExists) {
    throw new Error('Order still exists after delete transaction.');
  }

  console.log(`Order ${ORDER_ID} (${order.invoiceId}) fully reversed and deleted.`);
}

main()
  .catch(async (error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
