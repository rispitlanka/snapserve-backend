import { OrderPayMethod, Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const RESTAURANT_ID = 'RUSICHCHATTI';
const INVOICE_ID = 'INV-000637';
const REFUND_ID = 'cmtd4qjjn004prw0ra34zsrb6';

async function main() {
  const refund = await prisma.orderRefund.findUnique({
    where: { id: REFUND_ID },
    include: {
      order: {
        select: {
          invoiceId: true,
          restaurantId: true,
          registerId: true,
          registerAccountId: true,
        },
      },
    },
  });
  if (!refund) {
    throw new Error(`Refund not found: ${REFUND_ID}`);
  }
  if (refund.order.restaurantId !== RESTAURANT_ID) {
    throw new Error(`Refund is not for ${RESTAURANT_ID}.`);
  }
  if (refund.order.invoiceId !== INVOICE_ID) {
    throw new Error(`Refund is not for ${INVOICE_ID}.`);
  }
  if (refund.method !== OrderPayMethod.CASH) {
    throw new Error('Only cash refunds change register opening cash.');
  }

  const previousAccountId = refund.order.registerAccountId;
  if (!previousAccountId) {
    throw new Error(`${INVOICE_ID} has no linked register account.`);
  }

  const previous = await prisma.registerAccount.findUnique({
    where: { id: previousAccountId },
  });
  if (!previous?.closedAt) {
    throw new Error('Order register account is not closed; nothing to backfill.');
  }

  const next = await prisma.registerAccount.findFirst({
    where: {
      registerId: previous.registerId,
      restaurantId: RESTAURANT_ID,
      openedAt: { gte: previous.closedAt },
    },
    orderBy: { openedAt: 'asc' },
  });
  if (!next) {
    throw new Error('No following register session found to update opening balance.');
  }

  const refundAmount = new Prisma.Decimal(refund.amount.toString());
  const previousOnHand = new Prisma.Decimal(
    (previous.closingBalanceOnHand ?? previous.closingBalance ?? 0).toString(),
  );
  const nextOpening = new Prisma.Decimal(next.openingBalance.toString());
  const expectedOnHand = previousOnHand.sub(refundAmount);

  const refundAlreadyOnPrevious = refund.registerAccountId === previous.id;
  const chainStillIncludesRefund =
    nextOpening.eq(previousOnHand) && previousOnHand.eq(expectedOnHand) === false;

  if (refundAlreadyOnPrevious && nextOpening.eq(previousOnHand)) {
    console.log('Already consistent. Nothing to do.');
    console.log(`  previous closing on hand: ${previousOnHand}`);
    console.log(`  next opening: ${nextOpening}`);
    console.log(`  refund account: ${refund.registerAccountId}`);
    return;
  }

  if (!chainStillIncludesRefund && !refundAlreadyOnPrevious) {
    throw new Error(
      `Unexpected balances. previous on-hand=${previousOnHand} next opening=${nextOpening} refundAccount=${refund.registerAccountId}`,
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    const updatedPrevious = chainStillIncludesRefund
      ? await tx.registerAccount.update({
          where: { id: previous.id },
          data: {
            closingBalance: { decrement: refundAmount },
            closingBalanceOnHand: { decrement: refundAmount },
          },
        })
      : previous;

    const newOnHand = new Prisma.Decimal(
      (
        updatedPrevious.closingBalanceOnHand ??
        updatedPrevious.closingBalance ??
        0
      ).toString(),
    );

    const updatedNext = nextOpening.eq(newOnHand)
      ? next
      : await tx.registerAccount.update({
          where: { id: next.id },
          data: { openingBalance: newOnHand },
        });

    const updatedRefund =
      refund.registerAccountId === previous.id
        ? refund
        : await tx.orderRefund.update({
            where: { id: refund.id },
            data: { registerAccountId: previous.id },
          });

    return { updatedPrevious, updatedNext, updatedRefund, newOnHand };
  });

  console.log(`Fixed ${INVOICE_ID} cash refund ${refundAmount} on Register 1:`);
  console.log(
    `  previous session ${previous.id}: closing on-hand ${previousOnHand} -> ${result.newOnHand}`,
  );
  console.log(
    `  next session ${next.id}: opening ${nextOpening} -> ${result.updatedNext.openingBalance}`,
  );
  console.log(
    `  refund ${refund.id}: account ${refund.registerAccountId} -> ${result.updatedRefund.registerAccountId}`,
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
