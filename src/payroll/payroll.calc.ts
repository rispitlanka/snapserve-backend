import {
  AdjustmentKind,
  AdvanceRecoveryMode,
  AttendanceStatus,
  EmploymentType,
  PayType,
  Prisma,
} from '@prisma/client';

/**
 * Salary calculation for one employee and one month.
 *
 * Pure: no database access, no clock. Everything it needs comes in through
 * PayslipInput, and every figure it produces is returned, so it can be unit
 * tested line by line (including the worked example in the project plan) and
 * re-run at finalize time to check the draft is still current.
 *
 * Money is Prisma.Decimal throughout. Each line is rounded to 2 decimals
 * (half up) once, at the end of that line; later lines use the rounded value.
 */

const D = Prisma.Decimal;
type Decimal = Prisma.Decimal;

export const ZERO = new D(0);
const HUNDRED = new D(100);

export const round2 = (value: Decimal): Decimal =>
  value.toDecimalPlaces(2, D.ROUND_HALF_UP);

const min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);
const max0 = (a: Decimal) => (a.lt(0) ? ZERO : a);

/** National minimum monthly wage from January 2026 (Rs.). Warning only. */
export const MINIMUM_MONTHLY_WAGE = new D(30000);

export type PayrollRules = {
  workingDaysPerMonth: number;
  hoursPerDay: Decimal;
  otMultiplier: Decimal;
  otEpfLiable: boolean;
  epfEmployeeRate: Decimal;
  epfEmployerRate: Decimal;
  etfRate: Decimal;
};

export type AttendanceInput = {
  date: string;
  status: AttendanceStatus;
  checkIn: Date | null;
  checkOut: Date | null;
  otHours: Decimal;
};

export type AdjustmentInput = {
  id: string;
  kind: AdjustmentKind;
  label: string;
  amount: Decimal;
  epfLiable: boolean;
};

export type AdvanceInput = {
  id: string;
  date: string;
  /** amount − recoveredAmount, before this payslip */
  balance: Decimal;
  recoveryMode: AdvanceRecoveryMode;
  installmentAmount: Decimal | null;
};

export type PayslipInput = {
  rules: PayrollRules;
  employee: {
    payType: PayType;
    basicRate: Decimal;
    epfEnabled: boolean;
    employmentType: EmploymentType;
  };
  daysInMonth: number;
  /** Calendar days in the month on which the person was employed. */
  employedDays: number;
  /** Working days in the month (up to today) with no attendance record. */
  unmarkedDates: string[];
  /** Records on employed days only. */
  attendance: AttendanceInput[];
  adjustments: AdjustmentInput[];
  /** Open advances dated on or before the month end. */
  advances: AdvanceInput[];
  /** Leaves during this month: recover every open advance, up to the cap. */
  isFinalPayslip: boolean;
  /** Admin override of the total recovery (Draft only). null = automatic. */
  recoveryOverride: Decimal | null;
};

export type PayslipLine = {
  key: string;
  label: string;
  amount: string;
  kind: 'earning' | 'deduction' | 'info';
};

export type PayslipResult = {
  daysPresent: Decimal;
  daysAbsent: Decimal;
  otHours: Decimal;
  basicEarned: Decimal;
  noPayDeduction: Decimal;
  otPay: Decimal;
  additions: Decimal;
  gross: Decimal;
  epfBase: Decimal;
  epfEmployee: Decimal;
  epfEmployer: Decimal;
  etf: Decimal;
  otherDeductions: Decimal;
  advanceRecovery: Decimal;
  net: Decimal;
  /** What the recovery plans asked for this month (before the cap). */
  advanceDue: Decimal;
  /** Recovery not taken this month, carried to the next payroll. */
  advanceCarriedForward: Decimal;
  /** Per advance, oldest first. Applied to the advances at finalize. */
  recoveries: { advanceId: string; amount: Decimal }[];
  lines: PayslipLine[];
  warnings: string[];
  /** Blocks finalize until fixed. */
  blockers: string[];
};

const fmt = (d: Decimal) => d.toFixed(2);

const countStatuses = (records: AttendanceInput[]) => {
  const counts: Record<AttendanceStatus, number> = {
    PRESENT: 0,
    ABSENT: 0,
    HALF_DAY: 0,
    PAID_LEAVE: 0,
    UNPAID_LEAVE: 0,
    DAY_OFF: 0,
    HOLIDAY: 0,
  };
  for (const r of records) counts[r.status] += 1;
  return counts;
};

/** Hours for an hourly worker on one record (excluding OT). */
const hoursForRecord = (r: AttendanceInput, hoursPerDay: Decimal): Decimal => {
  const measured =
    r.checkIn && r.checkOut
      ? max0(
          new D(r.checkOut.getTime() - r.checkIn.getTime())
            .div(3_600_000)
            .sub(r.otHours),
        )
      : null;
  switch (r.status) {
    case AttendanceStatus.PRESENT:
      return measured ?? hoursPerDay;
    case AttendanceStatus.HALF_DAY:
      return measured ?? hoursPerDay.div(2);
    case AttendanceStatus.PAID_LEAVE:
    case AttendanceStatus.HOLIDAY:
      return hoursPerDay;
    default:
      return ZERO;
  }
};

export const calculatePayslip = (input: PayslipInput): PayslipResult => {
  const { rules, employee } = input;
  const lines: PayslipLine[] = [];
  const warnings: string[] = [];
  const blockers: string[] = [];

  const counts = countStatuses(input.attendance);
  const halfDays = new D(counts.HALF_DAY);
  const otHours = input.attendance.reduce((s, r) => s.add(r.otHours), ZERO);
  const daysPresent = new D(counts.PRESENT).add(halfDays.div(2));
  const daysAbsent = new D(counts.ABSENT + counts.UNPAID_LEAVE).add(
    halfDays.div(2),
  );

  // ── Earned basic ────────────────────────────────────────────────────────
  let basicEarned: Decimal;
  let noPayDeduction = ZERO;
  let hourlyRate: Decimal;

  if (employee.payType === PayType.MONTHLY) {
    const basic = employee.basicRate;
    const dailyRate = basic.div(rules.workingDaysPerMonth);
    hourlyRate = dailyRate.div(rules.hoursPerDay);

    const noPayDays = new D(counts.ABSENT + counts.UNPAID_LEAVE).add(
      halfDays.mul(0.5),
    );
    const absenceNoPay = round2(noPayDays.mul(dailyRate));
    // Joiners and leavers: pro-rate by calendar days employed.
    const notEmployedDays = input.daysInMonth - input.employedDays;
    const notEmployedNoPay =
      notEmployedDays > 0
        ? round2(basic.mul(notEmployedDays).div(input.daysInMonth))
        : ZERO;
    noPayDeduction = min(absenceNoPay.add(notEmployedNoPay), basic);
    basicEarned = basic.sub(noPayDeduction);

    lines.push({
      key: 'basic',
      label: 'Basic salary',
      amount: fmt(basic),
      kind: 'earning',
    });
    if (notEmployedNoPay.gt(0)) {
      lines.push({
        key: 'notEmployed',
        label: `Not employed (${notEmployedDays} of ${input.daysInMonth} days)`,
        amount: fmt(notEmployedNoPay.neg()),
        kind: 'deduction',
      });
    }
    if (absenceNoPay.gt(0)) {
      lines.push({
        key: 'noPay',
        label: `No-pay (${noPayDays.toString()} days × ${fmt(round2(dailyRate))})`,
        amount: fmt(absenceNoPay.neg()),
        kind: 'deduction',
      });
    }
    if (
      employee.employmentType !== EmploymentType.CASUAL &&
      basic.lt(MINIMUM_MONTHLY_WAGE)
    ) {
      warnings.push(
        `Monthly basic is below the national minimum wage (Rs. ${MINIMUM_MONTHLY_WAGE.toFixed(0)}).`,
      );
    }
  } else if (employee.payType === PayType.DAILY) {
    const dayRate = employee.basicRate;
    hourlyRate = dayRate.div(rules.hoursPerDay);
    const paidDays = new D(
      counts.PRESENT + counts.PAID_LEAVE + counts.HOLIDAY,
    ).add(halfDays.mul(0.5));
    basicEarned = round2(paidDays.mul(dayRate));
    lines.push({
      key: 'basic',
      label: `Wages (${paidDays.toString()} days × ${fmt(dayRate)})`,
      amount: fmt(basicEarned),
      kind: 'earning',
    });
  } else {
    hourlyRate = employee.basicRate;
    const hours = input.attendance.reduce(
      (s, r) => s.add(hoursForRecord(r, rules.hoursPerDay)),
      ZERO,
    );
    basicEarned = round2(hours.mul(hourlyRate));
    lines.push({
      key: 'basic',
      label: `Wages (${hours.toDecimalPlaces(2).toString()} h × ${fmt(hourlyRate)})`,
      amount: fmt(basicEarned),
      kind: 'earning',
    });
  }

  // ── OT, additions, gross ───────────────────────────────────────────────
  const otPay = round2(otHours.mul(hourlyRate).mul(rules.otMultiplier));
  if (otPay.gt(0)) {
    lines.push({
      key: 'ot',
      label: `Overtime (${otHours.toString()} h × ${fmt(round2(hourlyRate))} × ${rules.otMultiplier.toString()})`,
      amount: fmt(otPay),
      kind: 'earning',
    });
  }

  let additions = ZERO;
  let epfLiableAdditions = ZERO;
  let otherDeductions = ZERO;
  for (const adj of input.adjustments) {
    const amount = round2(adj.amount);
    if (adj.kind === AdjustmentKind.ADDITION) {
      additions = additions.add(amount);
      if (adj.epfLiable) epfLiableAdditions = epfLiableAdditions.add(amount);
      lines.push({
        key: `adj:${adj.id}`,
        label: adj.label,
        amount: fmt(amount),
        kind: 'earning',
      });
    } else {
      otherDeductions = otherDeductions.add(amount);
    }
  }

  const gross = basicEarned.add(otPay).add(additions);

  // ── EPF / ETF ──────────────────────────────────────────────────────────
  let epfBase = ZERO;
  let epfEmployee = ZERO;
  let epfEmployer = ZERO;
  let etf = ZERO;
  if (employee.epfEnabled) {
    epfBase = basicEarned
      .add(epfLiableAdditions)
      .add(rules.otEpfLiable ? otPay : ZERO);
    epfEmployee = round2(epfBase.mul(rules.epfEmployeeRate).div(HUNDRED));
    epfEmployer = round2(epfBase.mul(rules.epfEmployerRate).div(HUNDRED));
    etf = round2(epfBase.mul(rules.etfRate).div(HUNDRED));
    lines.push({
      key: 'epfEmployee',
      label: `EPF employee ${rules.epfEmployeeRate.toString()}% of ${fmt(epfBase)}`,
      amount: fmt(epfEmployee.neg()),
      kind: 'deduction',
    });
  }

  for (const adj of input.adjustments) {
    if (adj.kind === AdjustmentKind.DEDUCTION) {
      lines.push({
        key: `adj:${adj.id}`,
        label: adj.label,
        amount: fmt(round2(adj.amount).neg()),
        kind: 'deduction',
      });
    }
  }

  // ── Advance recovery (capped so net never goes below zero) ─────────────
  const beforeRecovery = gross.sub(epfEmployee).sub(otherDeductions);
  if (beforeRecovery.lt(0)) {
    blockers.push(
      `Deductions are Rs. ${fmt(beforeRecovery.neg())} more than pay. Reduce a deduction before finalizing.`,
    );
  }

  const ordered = [...input.advances].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const totalBalance = ordered.reduce((s, a) => s.add(a.balance), ZERO);
  const dueFor = (a: AdvanceInput) =>
    input.isFinalPayslip ||
    a.recoveryMode === AdvanceRecoveryMode.FULL_NEXT_PAYROLL
      ? a.balance
      : min(a.installmentAmount ?? a.balance, a.balance);
  const advanceDue = ordered.reduce((s, a) => s.add(dueFor(a)), ZERO);

  let target =
    input.recoveryOverride !== null
      ? min(max0(input.recoveryOverride), totalBalance)
      : advanceDue;
  target = min(target, max0(beforeRecovery));

  const recoveries: { advanceId: string; amount: Decimal }[] = [];
  let remaining = target;
  // Oldest first. With an override, take each advance's full balance in
  // order; otherwise each plan's due amount.
  for (const a of ordered) {
    if (remaining.lte(0)) break;
    const want = input.recoveryOverride !== null ? a.balance : dueFor(a);
    const take = min(want, remaining);
    if (take.gt(0)) {
      recoveries.push({ advanceId: a.id, amount: take });
      remaining = remaining.sub(take);
    }
  }
  const advanceRecovery = target.sub(remaining);
  const carried = max0(advanceDue.sub(advanceRecovery));

  if (advanceRecovery.gt(0)) {
    lines.push({
      key: 'advance',
      label: 'Advance recovery',
      amount: fmt(advanceRecovery.neg()),
      kind: 'deduction',
    });
  }
  if (input.recoveryOverride === null && carried.gt(0)) {
    lines.push({
      key: 'advanceCarried',
      label: `Advance not recovered this month, carried forward`,
      amount: fmt(carried),
      kind: 'info',
    });
    warnings.push(
      `Rs. ${fmt(carried)} of advances could not be recovered (pay too low) and carries to next month.`,
    );
  }
  if (input.isFinalPayslip && totalBalance.gt(advanceRecovery)) {
    warnings.push(
      `Final payslip: Rs. ${fmt(totalBalance.sub(advanceRecovery))} of advances remains unrecovered.`,
    );
  }

  const net = beforeRecovery.sub(advanceRecovery);

  if (input.unmarkedDates.length > 0) {
    blockers.push(
      `${input.unmarkedDates.length} ${input.unmarkedDates.length === 1 ? 'day is' : 'days are'} not marked in attendance.`,
    );
  }

  if (employee.epfEnabled) {
    lines.push(
      {
        key: 'epfEmployer',
        label: `EPF employer ${rules.epfEmployerRate.toString()}% (paid by restaurant)`,
        amount: fmt(epfEmployer),
        kind: 'info',
      },
      {
        key: 'etf',
        label: `ETF ${rules.etfRate.toString()}% (paid by restaurant)`,
        amount: fmt(etf),
        kind: 'info',
      },
    );
  }

  return {
    daysPresent,
    daysAbsent,
    otHours,
    basicEarned,
    noPayDeduction,
    otPay,
    additions,
    gross,
    epfBase,
    epfEmployee,
    epfEmployer,
    etf,
    otherDeductions,
    advanceRecovery,
    net,
    advanceDue,
    advanceCarriedForward: carried,
    recoveries,
    lines,
    warnings,
    blockers,
  };
};
