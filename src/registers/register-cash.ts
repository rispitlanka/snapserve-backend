import { BadRequestException } from '@nestjs/common';
import {
  OrderPayMethod,
  OrderStatus,
  Prisma,
  PurchaseReturnStatus,
  PurchaseSettlementMethod,
} from '@prisma/client';

/**
 * Cash the system expects in a register's drawer right now: the same figure
 * the register close calls expectedClosingBalance.
 *
 *   opening float + cash payments − cash refunds + cash-ins − cash-outs
 *   − expenses − purchase payments + cash purchase refunds
 *   − petty-cash reimbursements
 *
 * RegistersService.currentAccountPaymentSummary computes this inline as
 * part of its wider summary; register-cash.spec.ts runs both on the same
 * data and fails if they ever disagree.
 */

type Db = Pick<
  Prisma.TransactionClient,
  | 'orderPayment'
  | 'orderRefund'
  | 'registerCashMovement'
  | 'expense'
  | 'purchasePayment'
  | 'pettyCashEntry'
  | 'purchaseReturn'
>;

export type OpenAccount = {
  id: string;
  registerId: string;
  openedAt: Date;
  openingBalance: Prisma.Decimal;
};

const ZERO = new Prisma.Decimal(0);
const or0 = (v: Prisma.Decimal | null | undefined) => v ?? ZERO;

export const expectedRegisterCash = async (
  db: Db,
  account: OpenAccount,
): Promise<Prisma.Decimal> => {
  const notVoided = { order: { status: { not: OrderStatus.VOIDED } } };
  const [
    payments,
    refunds,
    cashIn,
    cashOut,
    expenses,
    purchases,
    petty,
    returns,
  ] = await Promise.all([
    db.orderPayment.aggregate({
      where: {
        registerAccountId: account.id,
        method: OrderPayMethod.CASH,
        ...notVoided,
      },
      _sum: { amount: true },
    }),
    db.orderRefund.aggregate({
      where: {
        registerAccountId: account.id,
        method: OrderPayMethod.CASH,
        ...notVoided,
      },
      _sum: { amount: true },
    }),
    db.registerCashMovement.aggregate({
      where: { registerAccountId: account.id, type: 'CASH_IN' },
      _sum: { amount: true },
    }),
    db.registerCashMovement.aggregate({
      where: { registerAccountId: account.id, type: 'CASH_OUT' },
      _sum: { amount: true },
    }),
    db.expense.aggregate({
      where: { registerAccountId: account.id },
      _sum: { amount: true },
    }),
    db.purchasePayment.aggregate({
      where: { registerAccountId: account.id },
      _sum: { amount: true },
    }),
    db.pettyCashEntry.aggregate({
      where: {
        registerId: account.registerId,
        createdAt: { gte: account.openedAt },
        type: 'REIMBURSEMENT',
      },
      _sum: { amount: true },
    }),
    db.purchaseReturn.aggregate({
      where: {
        registerAccountId: account.id,
        status: PurchaseReturnStatus.ACTIVE,
        refundMethod: PurchaseSettlementMethod.CASH,
      },
      _sum: { refundAmount: true },
    }),
  ]);

  return account.openingBalance
    .add(or0(payments._sum.amount))
    .sub(or0(refunds._sum.amount))
    .add(or0(cashIn._sum.amount))
    .sub(or0(cashOut._sum.amount))
    .sub(or0(expenses._sum.amount))
    .sub(or0(purchases._sum.amount))
    .add(or0(returns._sum.refundAmount))
    .sub(or0(petty._sum.amount));
};

type RegisterLockDb = Pick<
  Prisma.TransactionClient,
  'registerAccount' | '$queryRaw'
>;

/**
 * Locks the register's open session inside the transaction that records a cash expense.
 */
export const lockOpenRegisterAccount = async (
  tx: RegisterLockDb,
  restaurantId: string,
  registerId: string | undefined,
): Promise<OpenAccount & { registerName: string }> => {
  const account = await tx.registerAccount.findFirst({
    where: {
      restaurantId,
      registerId,
      closedAt: null,
      register: { isActive: true },
    },
    select: {
      id: true,
      registerId: true,
      openedAt: true,
      openingBalance: true,
      register: { select: { name: true } },
    },
  });
  if (!account) {
    throw new BadRequestException(
      'That register is not open. Choose an open register, or pay by bank.',
    );
  }

  // Row lock until commit: a second payment from this register waits here
  // and then sees the first one's expense.
  await tx.$queryRaw`SELECT id FROM "RegisterAccount" WHERE id = ${account.id} FOR UPDATE`;
  return { ...account, registerName: account.register.name };
};

/** Locks the open session and checks the expected drawer balance for payroll payments. */
export const lockRegisterForCashPayment = async (
  tx: Db & RegisterLockDb,
  restaurantId: string,
  registerId: string | undefined,
  amount: Prisma.Decimal,
): Promise<OpenAccount & { registerName: string }> => {
  const account = await lockOpenRegisterAccount(tx, restaurantId, registerId);
  const inDrawer = await expectedRegisterCash(tx, account);
  if (amount.gt(inDrawer)) {
    throw new BadRequestException(
      `${account.registerName} has only Rs. ${inDrawer.toFixed(2)} in the drawer, not enough for Rs. ${amount.toFixed(2)}. Pay by bank, or record a cash-in on the register first.`,
    );
  }
  return account;
};
