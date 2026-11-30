import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Signed share token for public bill links.
 *
 * Invoice ids are sequential (INV-000123), so `invoiceId + restaurantId` alone
 * lets anyone walk through every bill. The link now also carries an HMAC of
 * both values; without the server secret it cannot be guessed. No database
 * column is needed, so existing orders get a token without a migration.
 *
 * Secret: PUBLIC_BILL_LINK_SECRET, falling back to JWT_SECRET. Changing the
 * secret invalidates every bill link already sent to customers.
 */
const TOKEN_BYTES = 16; // 128 bits, 22 base64url chars

const resolveSecret = (): string => {
  const secret =
    process.env.PUBLIC_BILL_LINK_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('PUBLIC_BILL_LINK_SECRET or JWT_SECRET must be set.');
  }
  return secret;
};

export const signPublicBillToken = (
  restaurantId: string,
  invoiceId: string,
): string =>
  createHmac('sha256', resolveSecret())
    .update(`public-bill:v1:${restaurantId}:${invoiceId}`)
    .digest()
    .subarray(0, TOKEN_BYTES)
    .toString('base64url');

export const verifyPublicBillToken = (
  restaurantId: string,
  invoiceId: string,
  token: string | undefined,
): boolean => {
  if (!token) return false;
  const expected = Buffer.from(signPublicBillToken(restaurantId, invoiceId));
  const given = Buffer.from(token.trim());
  return expected.length === given.length && timingSafeEqual(expected, given);
};
