import { PayrollRunStatus, Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'payrollRun'>;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2026-12" → "December 2026" */
export const formatPeriodMonth = (periodMonth: string): string => {
  const [y, m] = periodMonth.split('-').map(Number);
  return `${MONTH_NAMES[m - 1] ?? periodMonth} ${y}`;
};

/**
 * A month is locked once its payroll run is finalized (or paid). Attendance
 * and adjustments for that month can't change after that; corrections go
 * into the next month as an adjustment.
 */
export const isPeriodLocked = async (
  db: Db,
  restaurantId: string,
  periodMonth: string,
): Promise<boolean> => {
  const run = await db.payrollRun.findUnique({
    where: { restaurantId_periodMonth: { restaurantId, periodMonth } },
    select: { status: true },
  });
  return !!run && run.status !== PayrollRunStatus.DRAFT;
};

export const periodLockedMessage = (periodMonth: string): string =>
  `Payroll for ${formatPeriodMonth(periodMonth)} is finalized, so its attendance can't be changed. Record a correction as an adjustment in next month's payroll.`;
