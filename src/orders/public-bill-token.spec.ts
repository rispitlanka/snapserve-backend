import {
  signPublicBillToken,
  verifyPublicBillToken,
} from './public-bill-token';

describe('public bill token', () => {
  const original = { ...process.env };

  beforeEach(() => {
    process.env.PUBLIC_BILL_LINK_SECRET = 'test-secret';
  });

  afterAll(() => {
    process.env = original;
  });

  it('verifies a token for the same restaurant and invoice', () => {
    const token = signPublicBillToken('rest-1', 'INV-000123');
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(verifyPublicBillToken('rest-1', 'INV-000123', token)).toBe(true);
  });

  it('rejects the token on the next invoice number (no enumeration)', () => {
    const token = signPublicBillToken('rest-1', 'INV-000123');
    expect(verifyPublicBillToken('rest-1', 'INV-000124', token)).toBe(false);
  });

  it('rejects the token for another restaurant', () => {
    const token = signPublicBillToken('rest-1', 'INV-000123');
    expect(verifyPublicBillToken('rest-2', 'INV-000123', token)).toBe(false);
  });

  it('rejects missing or malformed tokens', () => {
    expect(verifyPublicBillToken('rest-1', 'INV-000123', undefined)).toBe(
      false,
    );
    expect(verifyPublicBillToken('rest-1', 'INV-000123', '')).toBe(false);
    expect(verifyPublicBillToken('rest-1', 'INV-000123', 'short')).toBe(false);
  });

  it('changes when the secret changes', () => {
    const token = signPublicBillToken('rest-1', 'INV-000123');
    process.env.PUBLIC_BILL_LINK_SECRET = 'rotated';
    expect(verifyPublicBillToken('rest-1', 'INV-000123', token)).toBe(false);
  });
});
