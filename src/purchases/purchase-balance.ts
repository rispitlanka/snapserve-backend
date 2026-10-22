import {
  Prisma,
  PurchasePaymentMethod,
  PurchaseReturnStatus,
} from '@prisma/client';

type BalanceInput = {
  paymentMethod?: PurchasePaymentMethod;
  subTotal: Prisma.Decimal;
  payments: { amount: Prisma.Decimal }[];
  returns?: {
    status: PurchaseReturnStatus;
    appliedToOutstanding: Prisma.Decimal;
    totalValue?: Prisma.Decimal;
    refundAmount?: Prisma.Decimal;
  }[];
};

const dec = (value: Prisma.Decimal | number | string) =>
  new Prisma.Decimal(value.toString());

const sum = (values: Prisma.Decimal[]) =>
  values.reduce((acc, v) => acc.add(dec(v)), new Prisma.Decimal(0));

const activeReturns = (input: BalanceInput) =>
  (input.returns ?? []).filter((r) => r.status === PurchaseReturnStatus.ACTIVE);

/**
 * What is still owed to the supplier:
 * subTotal − payments − (return value applied against the balance).
 * Refunded return value does not change it (that money came back separately).
 * A cash purchase is paid in full when posted, so it never owes anything.
 */
export function purchaseOwed(input: BalanceInput): Prisma.Decimal {
  if (input.paymentMethod === PurchasePaymentMethod.CASH) {
    return new Prisma.Decimal(0);
  }
  const owed = dec(input.subTotal)
    .sub(sum(input.payments.map((p) => p.amount)))
    .sub(sum(activeReturns(input).map((r) => r.appliedToOutstanding)));
  return owed.lt(0) ? new Prisma.Decimal(0) : owed;
}

/** Total value of goods returned (active returns only). */
export function purchaseReturnedValue(input: BalanceInput): Prisma.Decimal {
  return sum(activeReturns(input).map((r) => r.totalValue ?? dec(0)));
}

/** Money the supplier refunded for returns (active returns only). */
export function purchaseRefundedTotal(input: BalanceInput): Prisma.Decimal {
  return sum(activeReturns(input).map((r) => r.refundAmount ?? dec(0)));
}
