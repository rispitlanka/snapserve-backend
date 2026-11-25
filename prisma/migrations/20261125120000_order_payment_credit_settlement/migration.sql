-- Credit settlement is recorded on the payment itself.
-- A cash payment on an older bill is still a cash sale unless this flag is set.
ALTER TABLE "OrderPayment" ADD COLUMN "creditSettlement" BOOLEAN NOT NULL DEFAULT false;

-- Backfill payments created by the credit-settlement action.
-- Those writes and their CREDIT_SETTLED audit rows commit together.
WITH events AS (
  SELECT
    e.id AS event_id,
    e."orderId",
    e."createdAt",
    round((e.payload->>'amount')::numeric, 2) AS amount
  FROM "OrderAuditEvent" e
  WHERE e."eventType" = 'CREDIT_SETTLED'
    AND jsonb_typeof(e.payload->'amount') = 'number'
),
candidates AS (
  SELECT
    ev.event_id,
    p.id AS payment_id,
    abs(extract(epoch FROM (p."createdAt" - ev."createdAt"))) AS delta
  FROM events ev
  JOIN "OrderPayment" p
    ON p."orderId" = ev."orderId"
   AND round(p.amount, 2) = ev.amount
   AND p."createdAt" BETWEEN ev."createdAt" - interval '30 seconds'
                         AND ev."createdAt" + interval '30 seconds'
),
ranked AS (
  SELECT
    payment_id,
    row_number() OVER (PARTITION BY event_id ORDER BY delta, payment_id) AS event_rank,
    row_number() OVER (PARTITION BY payment_id ORDER BY delta, event_id) AS payment_rank
  FROM candidates
)
UPDATE "OrderPayment" p
SET "creditSettlement" = true
FROM ranked r
WHERE p.id = r.payment_id
  AND r.event_rank = 1
  AND r.payment_rank = 1;
