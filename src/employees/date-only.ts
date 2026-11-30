/**
 * Date-only helpers for staff records (join/leave dates, attendance days).
 * Columns are Postgres DATE, which Prisma reads and writes as UTC midnight,
 * so every value here is a UTC-midnight Date or a "YYYY-MM-DD" string.
 */

/** Restaurants run on Sri Lanka time; "today" means today there. */
export const BUSINESS_TIME_ZONE = 'Asia/Colombo';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-01" or an ISO date-time → UTC-midnight Date for a DATE column. */
export const toDateOnly = (value: string): Date => {
  const day = value.trim().slice(0, 10);
  if (!DATE_ONLY.test(day)) {
    throw new Error(`Invalid date: ${value}`);
  }
  const date = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    throw new Error(`Invalid date: ${value}`);
  }
  return date;
};

export const formatDateOnly = (date: Date): string =>
  date.toISOString().slice(0, 10);

/** Today's date in the business time zone, as "YYYY-MM-DD". */
export const todayDateOnly = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

/** First day and first day of next month for a "YYYY-MM" period. */
export const monthRange = (periodMonth: string): { from: Date; to: Date } => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodMonth)) {
    throw new Error(`Invalid month: ${periodMonth}`);
  }
  const [y, m] = periodMonth.split('-').map(Number);
  return {
    from: new Date(Date.UTC(y, m - 1, 1)),
    to: new Date(Date.UTC(y, m, 1)),
  };
};
