import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceStatus, PayrollRunStatus, Prisma } from '@prisma/client';
import { emptyTotals } from '../attendance/attendance.rules';
import type { AuthUser } from '../common/types/auth-user.type';
import { formatDateOnly, toDateOnly } from '../employees/date-only';
import { PrismaService } from '../prisma/prisma.service';
import { ZERO } from './payroll.calc';
import type { PayslipBreakdown } from './payroll.service';

const DAY_MS = 86_400_000;

/** Payroll that counts as real: drafts are still being worked out. */
const FINAL_RUN = { status: { not: PayrollRunStatus.DRAFT } };

const LEAVE_STATUSES: AttendanceStatus[] = [
  AttendanceStatus.ABSENT,
  AttendanceStatus.HALF_DAY,
  AttendanceStatus.PAID_LEAVE,
  AttendanceStatus.UNPAID_LEAVE,
];

const sum = <T>(rows: T[], pick: (row: T) => Prisma.Decimal) =>
  rows.reduce((s, r) => s.add(pick(r)), ZERO);

@Injectable()
export class PayrollReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private registerNames = async (
    restaurantId: string,
    ids: (string | null)[],
  ) => {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return new Map<string, string>();
    const rows = await this.prisma.register.findMany({
      where: { restaurantId, id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  };

  /**
   * One employee over any date range. Attendance and advances are filtered
   * by exact date; payslips, recoveries and adjustments by their month,
   * included when the month overlaps the range (finalized payroll only for
   * payslips). Advance balance: opening = advances before `from` minus
   * recoveries in months before `from`'s month.
   */
  async employeeStatement(
    actor: AuthUser,
    employeeId: string,
    fromStr: string,
    toStr: string,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    let from: Date;
    let to: Date;
    try {
      from = toDateOnly(fromStr);
      to = toDateOnly(toStr);
    } catch {
      throw new BadRequestException('from and to must be dates (YYYY-MM-DD).');
    }
    if (from > to) {
      throw new BadRequestException(
        'The from date must be on or before the to date.',
      );
    }
    const toExclusive = new Date(to.getTime() + DAY_MS);
    const fromMonth = formatDateOnly(from).slice(0, 7);
    const toMonth = formatDateOnly(to).slice(0, 7);

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, restaurantId },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        designation: true,
        payType: true,
        basicRate: true,
        employmentType: true,
        joinDate: true,
        leaveDate: true,
        status: true,
        epfEnabled: true,
        epfNumber: true,
      },
    });
    if (!employee) throw new NotFoundException('Employee not found.');

    const dateRange = { gte: from, lt: toExclusive };
    const [
      attendanceGroups,
      leaveRows,
      advancesInRange,
      advancesBefore,
      payslips,
      recoveredBefore,
      adjustments,
    ] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({
        by: ['status'],
        where: { restaurantId, employeeId, date: dateRange },
        _count: { _all: true },
        _sum: { otHours: true },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          restaurantId,
          employeeId,
          date: dateRange,
          status: { in: LEAVE_STATUSES },
        },
        select: { date: true, status: true, note: true },
        orderBy: { date: 'asc' },
      }),
      this.prisma.employeeAdvance.findMany({
        where: { restaurantId, employeeId, date: dateRange },
        orderBy: { date: 'asc' },
      }),
      this.prisma.employeeAdvance.aggregate({
        where: { restaurantId, employeeId, date: { lt: from } },
        _sum: { amount: true },
      }),
      this.prisma.payslip.findMany({
        where: {
          restaurantId,
          employeeId,
          periodMonth: { gte: fromMonth, lte: toMonth },
          payrollRun: FINAL_RUN,
        },
        orderBy: { periodMonth: 'asc' },
      }),
      this.prisma.payslip.aggregate({
        where: {
          restaurantId,
          employeeId,
          periodMonth: { lt: fromMonth },
          payrollRun: FINAL_RUN,
        },
        _sum: { advanceRecovery: true },
      }),
      this.prisma.payrollAdjustment.findMany({
        where: {
          restaurantId,
          employeeId,
          periodMonth: { gte: fromMonth, lte: toMonth },
        },
        orderBy: [{ periodMonth: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);

    const totals = emptyTotals();
    let otHours = ZERO;
    for (const g of attendanceGroups) {
      totals[g.status] = g._count._all;
      otHours = otHours.add(g._sum.otHours ?? ZERO);
    }
    totals.otHours = Number(otHours.toFixed(2));

    const names = await this.registerNames(
      restaurantId,
      advancesInRange.map((a) => a.registerId),
    );

    const given = sum(advancesInRange, (a) => a.amount);
    const recovered = sum(payslips, (p) => p.advanceRecovery);
    const opening = (advancesBefore._sum.amount ?? ZERO).sub(
      recoveredBefore._sum.advanceRecovery ?? ZERO,
    );

    return {
      from: formatDateOnly(from),
      to: formatDateOnly(to),
      employee: {
        ...employee,
        joinDate: formatDateOnly(employee.joinDate),
        leaveDate: employee.leaveDate
          ? formatDateOnly(employee.leaveDate)
          : null,
      },
      attendance: totals,
      leaveDates: leaveRows.map((r) => ({
        date: formatDateOnly(r.date),
        status: r.status,
        note: r.note,
      })),
      advances: advancesInRange.map((a) => ({
        id: a.id,
        date: formatDateOnly(a.date),
        amount: a.amount,
        source: a.source,
        registerName: a.registerId ? (names.get(a.registerId) ?? null) : null,
        reason: a.reason,
      })),
      recoveries: payslips
        .filter((p) => p.advanceRecovery.gt(0))
        .map((p) => ({
          periodMonth: p.periodMonth,
          amount: p.advanceRecovery,
        })),
      adjustments: adjustments.map((a) => ({
        periodMonth: a.periodMonth,
        kind: a.kind,
        label: a.label,
        amount: a.amount,
        finalized: a.payrollRunId !== null,
      })),
      payslips: payslips.map((p) => ({
        id: p.id,
        payrollRunId: p.payrollRunId,
        periodMonth: p.periodMonth,
        gross: p.gross,
        deductions: p.epfEmployee.add(p.otherDeductions).add(p.advanceRecovery),
        net: p.net,
        paidAt: p.paidAt,
        paidSource: p.paidSource,
      })),
      totals: {
        advancesGiven: given,
        gross: sum(payslips, (p) => p.gross),
        net: sum(payslips, (p) => p.net),
        netPaid: sum(
          payslips.filter((p) => p.paidAt),
          (p) => p.net,
        ),
      },
      advanceBalance: {
        opening,
        given,
        recovered,
        closing: opening.add(given).sub(recovered),
      },
    };
  }

  /** Finalized and paid runs between two months, with totals. */
  async payrollSummary(actor: AuthUser, from: string, to: string) {
    const restaurantId = this.requireRestaurant(actor);
    if (from > to) {
      throw new BadRequestException(
        'The from month must be on or before the to month.',
      );
    }
    const runs = await this.prisma.payrollRun.findMany({
      where: {
        restaurantId,
        periodMonth: { gte: from, lte: to },
        ...FINAL_RUN,
      },
      include: {
        payslips: {
          select: {
            gross: true,
            epfEmployee: true,
            otherDeductions: true,
            advanceRecovery: true,
            net: true,
            paidAt: true,
          },
        },
      },
      orderBy: { periodMonth: 'asc' },
    });
    const rows = runs.map((run) => {
      const p = run.payslips;
      return {
        id: run.id,
        periodMonth: run.periodMonth,
        status: run.status,
        staff: p.length,
        gross: sum(p, (x) => x.gross),
        epfEmployee: sum(p, (x) => x.epfEmployee),
        otherDeductions: sum(p, (x) => x.otherDeductions),
        advanceRecovery: sum(p, (x) => x.advanceRecovery),
        net: sum(p, (x) => x.net),
        netPaid: sum(
          p.filter((x) => x.paidAt),
          (x) => x.net,
        ),
        employerEpf: run.totalEmployerEpf,
        etf: run.totalEtf,
        epfEtfPaid: run.epfEtfPaidAt !== null,
        // What the month costs the restaurant: gross + employer EPF + ETF.
        cost: sum(p, (x) => x.gross)
          .add(run.totalEmployerEpf)
          .add(run.totalEtf),
      };
    });
    const total = (pick: (r: (typeof rows)[number]) => Prisma.Decimal) =>
      sum(rows, pick);
    return {
      from,
      to,
      rows,
      totals: {
        gross: total((r) => r.gross),
        epfEmployee: total((r) => r.epfEmployee),
        otherDeductions: total((r) => r.otherDeductions),
        advanceRecovery: total((r) => r.advanceRecovery),
        net: total((r) => r.net),
        netPaid: total((r) => r.netPaid),
        employerEpf: total((r) => r.employerEpf),
        etf: total((r) => r.etf),
        cost: total((r) => r.cost),
      },
    };
  }

  /** Everyone who still owes on an advance, with their balance. */
  async advancesOutstanding(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const advances = await this.prisma.employeeAdvance.findMany({
      where: { restaurantId, isSettled: false },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            designation: true,
            status: true,
          },
        },
      },
      orderBy: { date: 'asc' },
    });
    const byEmployee = new Map<
      string,
      {
        employee: (typeof advances)[number]['employee'];
        count: number;
        amount: Prisma.Decimal;
        recovered: Prisma.Decimal;
        oldest: string;
      }
    >();
    for (const a of advances) {
      const row = byEmployee.get(a.employeeId) ?? {
        employee: a.employee,
        count: 0,
        amount: ZERO,
        recovered: ZERO,
        oldest: formatDateOnly(a.date),
      };
      row.count += 1;
      row.amount = row.amount.add(a.amount);
      row.recovered = row.recovered.add(a.recoveredAmount);
      byEmployee.set(a.employeeId, row);
    }
    const rows = [...byEmployee.values()]
      .map((r) => ({ ...r, balance: r.amount.sub(r.recovered) }))
      .sort((a, b) => b.balance.comparedTo(a.balance));
    return {
      rows,
      totals: {
        amount: sum(rows, (r) => r.amount),
        recovered: sum(rows, (r) => r.recovered),
        balance: sum(rows, (r) => r.balance),
      },
    };
  }

  /**
   * EPF/ETF contributions for one finalized month, per employee, for the
   * monthly return to the EPF and ETF funds.
   */
  async epfEtf(actor: AuthUser, month: string) {
    const restaurantId = this.requireRestaurant(actor);
    const run = await this.prisma.payrollRun.findUnique({
      where: { restaurantId_periodMonth: { restaurantId, periodMonth: month } },
      include: {
        payslips: {
          where: { OR: [{ epfEmployee: { gt: 0 } }, { etf: { gt: 0 } }] },
          include: {
            employee: {
              select: {
                employeeCode: true,
                fullName: true,
                nic: true,
                epfNumber: true,
              },
            },
          },
          orderBy: { employee: { fullName: 'asc' } },
        },
      },
    });
    if (!run || run.status === PayrollRunStatus.DRAFT) {
      return { month, finalized: false, paidAt: null, rows: [], totals: null };
    }
    const rows = run.payslips.map((p) => {
      const breakdown = p.breakdown as unknown as PayslipBreakdown | null;
      return {
        employeeCode: p.employee.employeeCode,
        fullName: p.employee.fullName,
        nic: p.employee.nic,
        epfNumber: p.employee.epfNumber,
        earnings: new Prisma.Decimal(breakdown?.epfBase ?? 0),
        epfEmployee: p.epfEmployee,
        epfEmployer: p.epfEmployer,
        epfTotal: p.epfEmployee.add(p.epfEmployer),
        etf: p.etf,
      };
    });
    return {
      month,
      finalized: true,
      paidAt: run.epfEtfPaidAt,
      rows,
      totals: {
        earnings: sum(rows, (r) => r.earnings),
        epfEmployee: sum(rows, (r) => r.epfEmployee),
        epfEmployer: sum(rows, (r) => r.epfEmployer),
        epfTotal: sum(rows, (r) => r.epfTotal),
        etf: sum(rows, (r) => r.etf),
        grandTotal: sum(rows, (r) => r.epfTotal.add(r.etf)),
      },
    };
  }
}
