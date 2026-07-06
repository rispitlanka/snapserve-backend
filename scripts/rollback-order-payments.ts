import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const ORDER_ID = process.argv[2];

async function main() {
  if (!ORDER_ID) {
    throw new Error(
      'Usage: npx ts-node scripts/rollback-order-payments.ts <order-id>',
    );
  }

  const order = await prisma.order.findUnique({
    where: { id: ORDER_ID },
    include: {
      payments: true,
      refunds: true,
    },
  });

  if (!order) {
    throw new Error(`Order not found: ${ORDER_ID}`);
  }

  console.log('Order found:');
  console.log(`  id: ${order.id}`);
  console.log(`  invoiceId: ${order.invoiceId}`);
  console.log(`  status: ${order.status}`);
  console.log(`  paymentStatus: ${order.paymentStatus}`);
  console.log(`  totalAmount: ${order.totalAmount}`);
  console.log(`  returnedAmount: ${order.returnedAmount}`);
  console.log(`  payments count: ${order.payments.length}`);
  console.log(`  refunds count: ${order.refunds.length}`);

  if (order.status !== 'VOIDED') {
    console.warn(`WARNING: Order status is "${order.status}", not "VOIDED". Proceeding anyway.`);
  }

  const ops: Prisma.PrismaPromise<unknown>[] = [
    prisma.orderPayment.deleteMany({
      where: { orderId: ORDER_ID },
    }),
    prisma.orderRefund.deleteMany({
      where: { orderId: ORDER_ID },
    }),
    prisma.order.update({
      where: { id: ORDER_ID },
      data: {
        paymentStatus: 'PENDING',
        returnedAmount: new Prisma.Decimal(0),
      },
    }),
  ];

  console.log('Executing database transaction to rollback payments & refunds...');
  await prisma.$transaction(ops);
  console.log('Transaction completed successfully.');

  const updatedOrder = await prisma.order.findUnique({
    where: { id: ORDER_ID },
    include: {
      payments: true,
      refunds: true,
    },
  });

  console.log('Updated order details:');
  console.log(`  status: ${updatedOrder?.status}`);
  console.log(`  paymentStatus: ${updatedOrder?.paymentStatus}`);
  console.log(`  returnedAmount: ${updatedOrder?.returnedAmount}`);
  console.log(`  payments count: ${updatedOrder?.payments.length}`);
  console.log(`  refunds count: ${updatedOrder?.refunds.length}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
