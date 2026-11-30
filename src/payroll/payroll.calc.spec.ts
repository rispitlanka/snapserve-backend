import {
  AdjustmentKind,
  AdvanceRecoveryMode,
  AttendanceStatus,
  EmploymentType,
  PayType,
  Prisma,
} from '@prisma/client';
import {
  calculatePayslip,
  type AttendanceInput,
  type PayslipInput,
  type PayrollRules,
} from './payroll.calc';

const D = (v: number | string) => new Prisma.Decimal(v);

const rules: PayrollRules = {
  workingDaysPerMonth: 26,
  hoursPerDay: D(8),
  otMultiplier: D('1.5'),
  otEpfLiable: false,
  epfEmployeeRate: D(8),
  epfEmployerRate: D(12),
  etfRate: D(3),
};

const day = (
  n: number,
  status: AttendanceStatus,
  extra: Partial<AttendanceInput> = {},
): AttendanceInput => ({
  date: `2026-12-${String(n).padStart(2, '0')}`,
  status,
  checkIn: null,
  checkOut: null,
  otHours: D(0),
  ...extra,
});

/** 26 working days + 5 days off in a 31-day month. */
const month = (overrides: Record<number, Partial<AttendanceInput>> = {}) =>
  Array.from({ length: 31 }, (_, i) => {
    const n = i + 1;
    const base = n % 7 === 0 || n === 31 ? 'DAY_OFF' : 'PRESENT';
    return day(n, base as AttendanceStatus, overrides[n]);
  });

const base = (overrides: Partial<PayslipInput> = {}): PayslipInput => ({
  rules,
  employee: {
    payType: PayType.MONTHLY,
    basicRate: D(45000),
    epfEnabled: true,
    employmentType: EmploymentType.PERMANENT,
  },
  daysInMonth: 31,
  employedDays: 31,
  unmarkedDates: [],
  attendance: month(),
  adjustments: [],
  advances: [],
  isFinalPayslip: false,
  recoveryOverride: null,
  ...overrides,
});

const money = (d: Prisma.Decimal) => d.toFixed(2);

describe('calculatePayslip', () => {
  it('matches the worked example in the project plan', () => {
    // 45,000 basic, 26 days, 8 h, 2 days absent, 6 OT hours, 10,000 advance, EPF on
    const r = calculatePayslip(
      base({
        attendance: month({
          3: { status: AttendanceStatus.ABSENT },
          4: { status: AttendanceStatus.ABSENT },
          5: { otHours: D(6) },
        }),
        advances: [
          {
            id: 'adv-1',
            date: '2026-11-25',
            balance: D(10000),
            recoveryMode: AdvanceRecoveryMode.FULL_NEXT_PAYROLL,
            installmentAmount: null,
          },
        ],
      }),
    );

    expect(money(r.noPayDeduction)).toBe('3461.54');
    expect(money(r.otPay)).toBe('1947.12');
    expect(money(r.gross)).toBe('43485.58');
    expect(money(r.epfBase)).toBe('41538.46');
    expect(money(r.epfEmployee)).toBe('3323.08');
    expect(money(r.advanceRecovery)).toBe('10000.00');
    expect(money(r.net)).toBe('30162.50');
    expect(money(r.epfEmployer)).toBe('4984.62');
    expect(money(r.etf)).toBe('1246.15');
    // Cost to restaurant: advance + net + EPF/ETF payment = gross + employer EPF + ETF
    const cost = D(10000)
      .add(r.net)
      .add(r.epfEmployee)
      .add(r.epfEmployer)
      .add(r.etf);
    expect(money(cost)).toBe('49716.35');
    expect(money(r.gross.add(r.epfEmployer).add(r.etf))).toBe('49716.35');
    expect(r.recoveries).toEqual([{ advanceId: 'adv-1', amount: D(10000) }]);
    expect(r.blockers).toEqual([]);
  });

  it('half days count as half no-pay; unpaid leave as full', () => {
    const r = calculatePayslip(
      base({
        employee: { ...base().employee, epfEnabled: false },
        attendance: month({
          3: { status: AttendanceStatus.HALF_DAY },
          4: { status: AttendanceStatus.UNPAID_LEAVE },
          5: { status: AttendanceStatus.PAID_LEAVE },
        }),
      }),
    );
    // 1.5 days × 1,730.769… = 2,596.15
    expect(money(r.noPayDeduction)).toBe('2596.15');
    expect(money(r.net)).toBe('42403.85');
    expect(r.daysAbsent.toString()).toBe('1.5');
  });

  it('pro-rates a joiner by calendar days employed', () => {
    const r = calculatePayslip(
      base({
        employee: { ...base().employee, epfEnabled: false },
        employedDays: 16, // joined on the 16th
        attendance: month().slice(15),
      }),
    );
    // 15/31 of 45,000 = 21,774.19 not earned
    expect(money(r.noPayDeduction)).toBe('21774.19');
    expect(money(r.basicEarned)).toBe('23225.81');
    expect(r.lines.some((l) => l.key === 'notEmployed')).toBe(true);
  });

  it('pays daily staff for present, paid leave and holidays', () => {
    const r = calculatePayslip(
      base({
        employee: {
          payType: PayType.DAILY,
          basicRate: D(2000),
          epfEnabled: false,
          employmentType: EmploymentType.CASUAL,
        },
        attendance: [
          day(1, AttendanceStatus.PRESENT),
          day(2, AttendanceStatus.PRESENT, { otHours: D(2) }),
          day(3, AttendanceStatus.HALF_DAY),
          day(4, AttendanceStatus.PAID_LEAVE),
          day(5, AttendanceStatus.HOLIDAY),
          day(6, AttendanceStatus.ABSENT),
          day(7, AttendanceStatus.DAY_OFF),
        ],
      }),
    );
    // 4.5 paid days × 2,000; OT 2 h × 250 × 1.5
    expect(money(r.basicEarned)).toBe('9000.00');
    expect(money(r.otPay)).toBe('750.00');
    expect(money(r.net)).toBe('9750.00');
    expect(money(r.noPayDeduction)).toBe('0.00');
  });

  it('pays hourly staff from in/out times without double-paying OT', () => {
    const at = (h: number, m = 0) =>
      new Date(Date.UTC(2026, 11, 1, h - 5, m - 30)); // Sri Lanka clock time
    const r = calculatePayslip(
      base({
        employee: {
          payType: PayType.HOURLY,
          basicRate: D(300),
          epfEnabled: false,
          employmentType: EmploymentType.CASUAL,
        },
        attendance: [
          // 08:00–19:00 = 11 h, of which 2 h OT → 9 h normal
          day(1, AttendanceStatus.PRESENT, {
            checkIn: at(8),
            checkOut: at(19),
            otHours: D(2),
          }),
          day(2, AttendanceStatus.PRESENT), // no times → 8 h
          day(3, AttendanceStatus.HALF_DAY), // → 4 h
        ],
      }),
    );
    expect(money(r.basicEarned)).toBe('6300.00'); // 21 h × 300
    expect(money(r.otPay)).toBe('900.00'); // 2 h × 300 × 1.5
  });

  it('includes EPF-liable additions in the EPF base and subtracts deductions', () => {
    const r = calculatePayslip(
      base({
        adjustments: [
          {
            id: 'a1',
            kind: AdjustmentKind.ADDITION,
            label: 'Attendance bonus',
            amount: D(2000),
            epfLiable: true,
          },
          {
            id: 'a2',
            kind: AdjustmentKind.ADDITION,
            label: 'Festival bonus',
            amount: D(5000),
            epfLiable: false,
          },
          {
            id: 'a3',
            kind: AdjustmentKind.DEDUCTION,
            label: 'Breakage',
            amount: D(1500),
            epfLiable: false,
          },
        ],
      }),
    );
    expect(money(r.gross)).toBe('52000.00');
    expect(money(r.epfBase)).toBe('47000.00');
    expect(money(r.epfEmployee)).toBe('3760.00');
    expect(money(r.otherDeductions)).toBe('1500.00');
    expect(money(r.net)).toBe('46740.00');
  });

  describe('advance recovery', () => {
    const adv = (
      id: string,
      date: string,
      balance: number,
      installment?: number,
    ) => ({
      id,
      date,
      balance: D(balance),
      recoveryMode: installment
        ? AdvanceRecoveryMode.MONTHLY_INSTALLMENT
        : AdvanceRecoveryMode.FULL_NEXT_PAYROLL,
      installmentAmount: installment ? D(installment) : null,
    });

    it('takes installments oldest first', () => {
      const r = calculatePayslip(
        base({
          advances: [
            adv('new', '2026-12-10', 6000, 2000),
            adv('old', '2026-10-01', 3000, 1000),
          ],
        }),
      );
      expect(r.recoveries).toEqual([
        { advanceId: 'old', amount: D(1000) },
        { advanceId: 'new', amount: D(2000) },
      ]);
      expect(money(r.advanceRecovery)).toBe('3000.00');
    });

    it('caps recovery so net is never below zero and carries the rest', () => {
      const r = calculatePayslip(
        base({
          employee: { ...base().employee, epfEnabled: false },
          advances: [adv('big', '2026-12-01', 60000)],
        }),
      );
      expect(money(r.net)).toBe('0.00');
      expect(money(r.advanceRecovery)).toBe('45000.00');
      expect(money(r.advanceCarriedForward)).toBe('15000.00');
      expect(r.warnings.join(' ')).toMatch(/carries to next month/);
    });

    it('recovers every open advance on the final payslip', () => {
      const r = calculatePayslip(
        base({
          isFinalPayslip: true,
          advances: [adv('a', '2026-12-01', 6000, 1000)],
        }),
      );
      expect(money(r.advanceRecovery)).toBe('6000.00');
    });

    it('applies an admin override, oldest first, within the balance and the cap', () => {
      const r = calculatePayslip(
        base({
          recoveryOverride: D(4000),
          advances: [
            adv('old', '2026-10-01', 3000),
            adv('new', '2026-12-01', 5000),
          ],
        }),
      );
      expect(r.recoveries).toEqual([
        { advanceId: 'old', amount: D(3000) },
        { advanceId: 'new', amount: D(1000) },
      ]);
      const zero = calculatePayslip(
        base({
          recoveryOverride: D(0),
          advances: [adv('x', '2026-12-01', 5000)],
        }),
      );
      expect(money(zero.advanceRecovery)).toBe('0.00');
    });
  });

  it('blocks finalize on unmarked days and on deductions larger than pay', () => {
    const r = calculatePayslip(
      base({
        unmarkedDates: ['2026-12-30'],
        adjustments: [
          {
            id: 'fine',
            kind: AdjustmentKind.DEDUCTION,
            label: 'Fine',
            amount: D(100000),
            epfLiable: false,
          },
        ],
      }),
    );
    expect(r.blockers).toHaveLength(2);
  });

  it('warns for a monthly basic below minimum wage', () => {
    const r = calculatePayslip(
      base({
        employee: { ...base().employee, basicRate: D(25000) },
      }),
    );
    expect(r.warnings.join(' ')).toMatch(/minimum wage/);
  });
});
