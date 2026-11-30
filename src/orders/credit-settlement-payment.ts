/**
 * Drawer and register reports must use this check.
 * Bill date, counter open time, and a missing customer are not substitutes:
 * paying an older open bill is a cash sale. Only the credit-settlement
 * action, which requires a linked customer, sets `creditSettlement`.
 */
export function isCreditSettlementPayment(payment: {
  creditSettlement?: boolean | null;
}): boolean {
  return payment.creditSettlement === true;
}
