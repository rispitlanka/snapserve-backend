import { AttendanceStatus } from '@prisma/client';
import { BUSINESS_TIME_ZONE, formatDateOnly } from '../employees/date-only';

/**
 * Pure attendance rules, shared by the attendance module and (Phase 4) the
 * payroll run. Kept free of Prisma calls so they can be unit-tested directly.
 */

/** Statuses on which the employee actually worked, so times and OT make sense. */
export const WORKED_STATUSES: ReadonlySet<AttendanceStatus> = new Set([
  AttendanceStatus.PRESENT,
  AttendanceStatus.HALF_DAY,
  // Working on a day off or a public holiday is recorded with OT hours.
  AttendanceStatus.DAY_OFF,
  AttendanceStatus.HOLIDAY,
]);

export const allowsWorkDetails = (status: AttendanceStatus): boolean =>
  WORKED_STATUSES.has(status);

/** Employed on `day` (inclusive of join and leave dates). All UTC-midnight dates. */
export const isEmployedOn = (
  employee: { joinDate: Date; leaveDate: Date | null },
  day: Date,
): boolean =>
  employee.joinDate.getTime() <= day.getTime() &&
  (employee.leaveDate === null ||
    employee.leaveDate.getTime() >= day.getTime());

/** Every day of a month as UTC-midnight Dates, from a monthRange() result. */
export const daysBetween = (from: Date, toExclusive: Date): Date[] => {
  const days: Date[] = [];
  for (
    let t = from.getTime();
    t < toExclusive.getTime();
    t += 24 * 60 * 60 * 1000
  ) {
    days.push(new Date(t));
  }
  return days;
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * "08:30" on 2026-12-01 → the instant in Sri Lanka time (UTC+05:30, no DST).
 * When `after` is given and the time is earlier, it is taken as the next day
 * (a shift that ends after midnight).
 */
export const timeOnDay = (day: Date, hhmm: string, after?: Date): Date => {
  if (!HHMM.test(hhmm)) {
    throw new Error(`Invalid time: ${hhmm}`);
  }
  let instant = new Date(`${formatDateOnly(day)}T${hhmm}:00+05:30`);
  if (after && instant.getTime() <= after.getTime()) {
    instant = new Date(instant.getTime() + 24 * 60 * 60 * 1000);
  }
  return instant;
};

/** Instant → "HH:mm" in Sri Lanka time. */
export const formatTimeOfDay = (instant: Date | null): string | null => {
  if (!instant) return null;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: BUSINESS_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
};

export type AttendanceTotals = Record<AttendanceStatus, number> & {
  otHours: number;
};

export const emptyTotals = (): AttendanceTotals => ({
  PRESENT: 0,
  ABSENT: 0,
  HALF_DAY: 0,
  PAID_LEAVE: 0,
  UNPAID_LEAVE: 0,
  DAY_OFF: 0,
  HOLIDAY: 0,
  otHours: 0,
});
