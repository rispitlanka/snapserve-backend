import { isCreditSettlementPayment } from './credit-settlement-payment';

describe('isCreditSettlementPayment', () => {
  it('counts only payments recorded by credit settlement', () => {
    expect(isCreditSettlementPayment({ creditSettlement: true })).toBe(true);
  });

  it('keeps an older open bill paid in cash as a sale', () => {
    expect(isCreditSettlementPayment({ creditSettlement: false })).toBe(false);
    expect(isCreditSettlementPayment({})).toBe(false);
    expect(isCreditSettlementPayment({ creditSettlement: null })).toBe(false);
  });
});
