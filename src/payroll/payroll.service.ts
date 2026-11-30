import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdvanceSource,
  ExpenseSource,
  PayType,
  PayrollRunStatus,
  Prisma,
} from '@prisma/client';
import { daysBetween, isEmployedOn } from '../attendance/attendance.rules';
import type { AuthUser } from '../common/types/auth-user.type';
import {
  formatDateOnly,
  monthRange,
  todayDateOnly,
} from '../employees/date-only';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAdjustmentDto,
  EpfEtfPaidDto,
  PayPayslipsDto,
  UpdatePayrollSettingsDto,
  UpdatePayslipDto,
} from './dto/payroll.dto';
import {
  PAYMENT_METHOD_FOR_SOURCE,
  resolvePayrollCategoryId,
} from './payroll-expense';
import {
  ZERO,
  calculatePayslip,
  type PayrollRules,
  type PayslipResult,
} from './payroll.calc';
import { formatPeriodMonth, isPeriodLocked } from './period-lock';

const TX_OPTIONS = { maxWait: 10_000, timeout: 60_000 } as const;
const D = Prisma.Decimal;
type Decimal = Prisma.Decimal;

type Override = { recoveryOverride: Decimal | null; note: string | null };

type ComputedPayslip = {
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    payType: PayType;
    basicRate: Decimal;
  };
  result: PayslipResult;
  /** recoveredAmount on each advance when computed, to guard finalize. */
  priorRecovered: Map<string, Decimal>;
  override: Override;
  employedDays: number;
  daysInMonth: number;
  unmarkedDates: string[];
  attendanceCounts: Record<string, number>;
  rules: PayrollRules;
};

/** Stored in Payslip.breakdown: what the payslip shows and how it was worked out. */
export type PayslipBreakdown = {
  version: 1;
  lines: PayslipResult['lines'];
  warnings: string[];
  blockers: string[];
  recoveries: { advanceId: string; amount: string }[];
  advanceDue: string;
  advanceCarriedForward: string;
  epfBase: string;
  attendance: Record<string, number>;
  employedDays: number;
  daysInMonth: number;
  unmarkedDates: string[];
  recoveryOverride: string | null;
  rules: Record<string, string | number | boolean>;
};

const employeeSelect = {
  id: true,
  employeeCode: true,
  fullName: true,
  designation: true,
  payType: true,
  basicRate: true,
  epfEnabled: true,
  epfNumber: true,
  employmentType: true,
  joinDate: true,
  leaveDate: true,
  bankName: true,
  bankAccountNo: true,
} as const;

const money = (d: Decimal) => d.toFixed(2);

const parseBreakdown = (value: Prisma.JsonValue): PayslipBreakdown | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as unknown as PayslipBreakdown)
    : null;

@Injectable()
export class PayrollService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private parseMonth(month: string) {
    try {
      return monthRange(month);
    } catch {
      throw new BadRequestException('month must look like 2026-12.');
    }
  }

  // ── Settings ───────────────────────────────────────────────────────────

  private ensureSettings(restaurantId: string) {
    return this.prisma.payrollSettings.upsert({
      where: { restaurantId },
      create: { restaurantId },
      update: {},
    });
  }

  private settingsView(
    s: Awaited<ReturnType<PayrollService['ensureSettings']>>,
  ) {
    return {
      workingDaysPerMonth: s.workingDaysPerMonth,
      hoursPerDay: Number(s.hoursPerDay),
      otMultiplier: Number(s.otMultiplier),
      otEpfLiable: s.otEpfLiable,
      epfEmployeeRate: Number(s.epfEmployeeRate),
      epfEmployerRate: Number(s.epfEmployerRate),
      etfRate: Number(s.etfRate),
    };
  }

  async getSettings(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.settingsView(await this.ensureSettings(restaurantId));
  }

  /** Changes apply to drafts when they are regenerated; finalized runs keep their figures. */
  async updateSettings(actor: AuthUser, dto: UpdatePayrollSettingsDto) {
    const restaurantId = this.requireRestaurant(actor);
    await this.ensureSettings(restaurantId);
    const data: Prisma.PayrollSettingsUpdateInput = {};
    if (dto.workingDaysPerMonth !== undefined) {
      data.workingDaysPerMonth = dto.workingDaysPerMonth;
    }
    if (dto.hoursPerDay !== undefined)
      data.hoursPerDay = new D(dto.hoursPerDay);
    if (dto.otMultiplier !== undefined) {
      data.otMultiplier = new D(dto.otMultiplier);
    }
    if (dto.otEpfLiable !== undefined) data.otEpfLiable = dto.otEpfLiable;
    if (dto.epfEmployeeRate !== undefined) {
      data.epfEmployeeRate = new D(dto.epfEmployeeRate);
    }
    if (dto.epfEmployerRate !== undefined) {
      data.epfEmployerRate = new D(dto.epfEmployerRate);
    }
    if (dto.etfRate !== undefined) data.etfRate = new D(dto.etfRate);
    const saved = await this.prisma.payrollSettings.update({
      where: { restaurantId },
      data,
    });
    return this.settingsView(saved);
  }

  // ── Adjustments (one-off additions and deductions) ─────────────────────

  async listAdjustments(actor: AuthUser, month: string, employeeId?: string) {
    const restaurantId = this.requireRestaurant(actor);
    this.parseMonth(month);
    return this.prisma.payrollAdjustment.findMany({
      where: {
        restaurantId,
        periodMonth: month,
        ...(employeeId ? { employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async createAdjustment(actor: AuthUser, dto: CreateAdjustmentDto) {
    const restaurantId = this.requireRestaurant(actor);
    const { from, to } = this.parseMonth(dto.periodMonth);
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, restaurantId },
      select: { id: true, fullName: true, joinDate: true, leaveDate: true },
    });
    if (!employee) throw new NotFoundException('Employee not found.');
    if (
      employee.joinDate >= to ||
      (employee.leaveDate !== null && employee.leaveDate < from)
    ) {
      throw new BadRequestException(
        `${employee.fullName} was not employed in ${formatPeriodMonth(dto.periodMonth)}.`,
      );
    }
    if (await isPeriodLocked(this.prisma, restaurantId, dto.periodMonth)) {
      throw new ConflictException(
        `Payroll for ${formatPeriodMonth(dto.periodMonth)} is finalized. Add this to next month instead.`,
      );
    }
    return this.prisma.payrollAdjustment.create({
      data: {
        restaurantId,
        employeeId: employee.id,
        periodMonth: dto.periodMonth,
        kind: dto.kind,
        label: dto.label,
        amount: new D(dto.amount.toFixed(2)),
        epfLiable: dto.kind === 'ADDITION' ? (dto.epfLiable ?? false) : false,
        createdByUserId: actor.sub,
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
      },
    });
  }

  async deleteAdjustment(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const adj = await this.prisma.payrollAdjustment.findFirst({
      where: { id, restaurantId },
    });
    if (!adj) throw new NotFoundException('Adjustment not found.');
    if (
      adj.payrollRunId ||
      (await isPeriodLocked(this.prisma, restaurantId, adj.periodMonth))
    ) {
      throw new ConflictException(
        'This adjustment is part of a finalized payroll and can’t be removed.',
      );
    }
    await this.prisma.payrollAdjustment.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ── Calculation ────────────────────────────────────────────────────────

  /**
   * Works out every payslip for a month from current data: everyone employed
   * at any point in the month, their attendance, the month's adjustments and
   * their open advances dated up to the month end.
   */
  private async computeRun(
    restaurantId: string,
    periodMonth: string,
    overrides: Map<string, Override>,
  ): Promise<ComputedPayslip[]> {
    const { from, to } = this.parseMonth(periodMonth);
    const days = daysBetween(from, to);
    const today = todayDateOnly();
    const settings = await this.ensureSettings(restaurantId);
    const rules: PayrollRules = {
      workingDaysPerMonth: settings.workingDaysPerMonth,
      hoursPerDay: settings.hoursPerDay,
      otMultiplier: settings.otMultiplier,
      otEpfLiable: settings.otEpfLiable,
      epfEmployeeRate: settings.epfEmployeeRate,
      epfEmployerRate: settings.epfEmployerRate,
      etfRate: settings.etfRate,
    };

    const employees = await this.prisma.employee.findMany({
      where: {
        restaurantId,
        joinDate: { lt: to },
        OR: [{ leaveDate: null }, { leaveDate: { gte: from } }],
      },
      select: employeeSelect,
      orderBy: [{ designation: 'asc' }, { fullName: 'asc' }],
    });
    const ids = employees.map((e) => e.id);

    const [records, adjustments, advances] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: {
          restaurantId,
          employeeId: { in: ids },
          date: { gte: from, lt: to },
        },
      }),
      this.prisma.payrollAdjustment.findMany({
        where: { restaurantId, periodMonth, employeeId: { in: ids } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.employeeAdvance.findMany({
        where: {
          restaurantId,
          employeeId: { in: ids },
          isSettled: false,
          date: { lt: to },
        },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);

    const group = <T extends { employeeId: string }>(rows: T[]) => {
      const map = new Map<string, T[]>();
      for (const row of rows) {
        const list = map.get(row.employeeId) ?? [];
        list.push(row);
        map.set(row.employeeId, list);
      }
      return map;
    };
    const recordsBy = group(records);
    const adjustmentsBy = group(adjustments);
    const advancesBy = group(advances);

    return employees.map((employee) => {
      const employedDays = days.filter((d) => isEmployedOn(employee, d));
      const byDate = new Map(
        (recordsBy.get(employee.id) ?? []).map((r) => [
          formatDateOnly(r.date),
          r,
        ]),
      );
      const attendance = employedDays.flatMap((d) => {
        const r = byDate.get(formatDateOnly(d));
        return r
          ? [
              {
                date: formatDateOnly(d),
                status: r.status,
                checkIn: r.checkIn,
                checkOut: r.checkOut,
                otHours: r.otHours,
              },
            ]
          : [];
      });
      const unmarkedDates = employedDays
        .map(formatDateOnly)
        .filter((d) => d <= today && !byDate.has(d));
      const attendanceCounts: Record<string, number> = {};
      for (const a of attendance) {
        attendanceCounts[a.status] = (attendanceCounts[a.status] ?? 0) + 1;
      }

      const openAdvances = advancesBy.get(employee.id) ?? [];
      const override = overrides.get(employee.id) ?? {
        recoveryOverride: null,
        note: null,
      };

      const result = calculatePayslip({
        rules,
        employee,
        daysInMonth: days.length,
        employedDays: employedDays.length,
        unmarkedDates,
        attendance,
        adjustments: (adjustmentsBy.get(employee.id) ?? []).map((a) => ({
          id: a.id,
          kind: a.kind,
          label: a.label,
          amount: a.amount,
          epfLiable: a.epfLiable,
        })),
        advances: openAdvances.map((a) => ({
          id: a.id,
          date: formatDateOnly(a.date),
          balance: a.amount.sub(a.recoveredAmount),
          recoveryMode: a.recoveryMode,
          installmentAmount: a.installmentAmount,
        })),
        isFinalPayslip: employee.leaveDate !== null && employee.leaveDate < to,
        recoveryOverride: override.recoveryOverride,
      });

      return {
        employee,
        result,
        priorRecovered: new Map(
          openAdvances.map((a) => [a.id, a.recoveredAmount]),
        ),
        override,
        employedDays: employedDays.length,
        daysInMonth: days.length,
        unmarkedDates,
        attendanceCounts,
        rules,
      };
    });
  }

  private toPayslipRow(
    restaurantId: string,
    runId: string,
    periodMonth: string,
    c: ComputedPayslip,
  ): Prisma.PayslipCreateManyInput {
    const r = c.result;
    const breakdown: PayslipBreakdown = {
      version: 1,
      lines: r.lines,
      warnings: r.warnings,
      blockers: r.blockers,
      recoveries: r.recoveries.map((x) => ({
        advanceId: x.advanceId,
        amount: money(x.amount),
      })),
      advanceDue: money(r.advanceDue),
      advanceCarriedForward: money(r.advanceCarriedForward),
      epfBase: money(r.epfBase),
      attendance: c.attendanceCounts,
      employedDays: c.employedDays,
      daysInMonth: c.daysInMonth,
      unmarkedDates: c.unmarkedDates,
      recoveryOverride: c.override.recoveryOverride
        ? money(c.override.recoveryOverride)
        : null,
      rules: {
        workingDaysPerMonth: c.rules.workingDaysPerMonth,
        hoursPerDay: c.rules.hoursPerDay.toString(),
        otMultiplier: c.rules.otMultiplier.toString(),
        otEpfLiable: c.rules.otEpfLiable,
        epfEmployeeRate: c.rules.epfEmployeeRate.toString(),
        epfEmployerRate: c.rules.epfEmployerRate.toString(),
        etfRate: c.rules.etfRate.toString(),
      },
    };
    return {
      restaurantId,
      payrollRunId: runId,
      employeeId: c.employee.id,
      periodMonth,
      payType: c.employee.payType,
      basicRate: c.employee.basicRate,
      daysPresent: r.daysPresent,
      daysAbsent: r.daysAbsent,
      otHours: r.otHours,
      basicEarned: r.basicEarned,
      noPayDeduction: r.noPayDeduction,
      otPay: r.otPay,
      additions: r.additions,
      gross: r.gross,
      epfEmployee: r.epfEmployee,
      epfEmployer: r.epfEmployer,
      etf: r.etf,
      advanceRecovery: r.advanceRecovery,
      otherDeductions: r.otherDeductions,
      net: r.net,
      breakdown: breakdown as unknown as Prisma.InputJsonValue,
      note: c.override.note,
    };
  }

  private totals(computed: ComputedPayslip[]) {
    const sum = (pick: (r: PayslipResult) => Decimal) =>
      computed.reduce((s, c) => s.add(pick(c.result)), ZERO);
    return {
      totalGross: sum((r) => r.gross),
      totalNet: sum((r) => r.net),
      totalEmployerEpf: sum((r) => r.epfEmployer),
      totalEtf: sum((r) => r.etf),
    };
  }

  /** Same figures → same fingerprint. Used to tell whether a draft is stale. */
  private fingerprint(
    rows: {
      employeeId: string;
      gross: Decimal;
      net: Decimal;
      advanceRecovery: Decimal;
      epfEmployee: Decimal;
      epfEmployer: Decimal;
      etf: Decimal;
      otherDeductions: Decimal;
      blockers: number;
    }[],
  ) {
    return rows
      .map((r) =>
        [
          r.employeeId,
          money(r.gross),
          money(r.net),
          money(r.advanceRecovery),
          money(r.epfEmployee),
          money(r.epfEmployer),
          money(r.etf),
          money(r.otherDeductions),
          r.blockers,
        ].join(':'),
      )
      .sort()
      .join('|');
  }

  private fingerprintComputed(computed: ComputedPayslip[]) {
    return this.fingerprint(
      computed.map((c) => ({
        employeeId: c.employee.id,
        ...c.result,
        blockers: c.result.blockers.length,
      })),
    );
  }

  private fingerprintStored(
    payslips: {
      employeeId: string;
      gross: Decimal;
      net: Decimal;
      advanceRecovery: Decimal;
      epfEmployee: Decimal;
      epfEmployer: Decimal;
      etf: Decimal;
      otherDeductions: Decimal;
      breakdown: Prisma.JsonValue;
    }[],
  ) {
    return this.fingerprint(
      payslips.map((p) => ({
        ...p,
        blockers: parseBreakdown(p.breakdown)?.blockers.length ?? 0,
      })),
    );
  }

  private overridesFrom(
    payslips: {
      employeeId: string;
      note: string | null;
      breakdown: Prisma.JsonValue;
    }[],
  ): Map<string, Override> {
    return new Map(
      payslips.map((p) => {
        const raw = parseBreakdown(p.breakdown)?.recoveryOverride ?? null;
        return [
          p.employeeId,
          { recoveryOverride: raw === null ? null : new D(raw), note: p.note },
        ];
      }),
    );
  }

  /** Replaces a draft's payslips with freshly computed ones. */
  private async saveDraft(
    restaurantId: string,
    runId: string,
    periodMonth: string,
    computed: ComputedPayslip[],
  ) {
    await this.prisma.$transaction(async (tx) => {
      const run = await tx.payrollRun.findFirst({
        where: { id: runId, restaurantId },
        select: { status: true },
      });
      if (run?.status !== PayrollRunStatus.DRAFT) {
        throw new ConflictException('This payroll run is no longer a draft.');
      }
      await tx.payslip.deleteMany({ where: { payrollRunId: runId } });
      await tx.payslip.createMany({
        data: computed.map((c) =>
          this.toPayslipRow(restaurantId, runId, periodMonth, c),
        ),
      });
      await tx.payrollRun.update({
        where: { id: runId },
        data: this.totals(computed),
      });
    }, TX_OPTIONS);
  }

  // ── Runs ───────────────────────────────────────────────────────────────

  async listRuns(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const runs = await this.prisma.payrollRun.findMany({
      where: { restaurantId },
      orderBy: { periodMonth: 'desc' },
      include: { payslips: { select: { paidAt: true } } },
    });
    return runs.map(({ payslips, ...run }) => ({
      ...run,
      employeeCount: payslips.length,
      paidCount: payslips.filter((p) => p.paidAt).length,
    }));
  }

  /** Creates the month's draft, or regenerates it from current data. */
  async generate(actor: AuthUser, month: string) {
    const restaurantId = this.requireRestaurant(actor);
    this.parseMonth(month);
    if (month > todayDateOnly().slice(0, 7)) {
      throw new BadRequestException('Payroll can’t be run for a future month.');
    }

    const existing = await this.prisma.payrollRun.findUnique({
      where: { restaurantId_periodMonth: { restaurantId, periodMonth: month } },
      include: {
        payslips: { select: { employeeId: true, note: true, breakdown: true } },
      },
    });
    if (existing && existing.status !== PayrollRunStatus.DRAFT) {
      throw new ConflictException(
        `Payroll for ${formatPeriodMonth(month)} is already finalized.`,
      );
    }

    const computed = await this.computeRun(
      restaurantId,
      month,
      this.overridesFrom(existing?.payslips ?? []),
    );
    if (computed.length === 0) {
      throw new BadRequestException(
        `No one was employed in ${formatPeriodMonth(month)}.`,
      );
    }

    let runId = existing?.id;
    if (!runId) {
      try {
        runId = (
          await this.prisma.payrollRun.create({
            data: { restaurantId, periodMonth: month },
            select: { id: true },
          })
        ).id;
      } catch (error) {
        // Two admins pressed "Run payroll" at once; use the run that won.
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          runId = (
            await this.prisma.payrollRun.findUniqueOrThrow({
              where: {
                restaurantId_periodMonth: { restaurantId, periodMonth: month },
              },
              select: { id: true },
            })
          ).id;
        } else {
          throw error;
        }
      }
    }
    await this.saveDraft(restaurantId, runId, month, computed);
    return this.getRun(actor, runId);
  }

  async getRun(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const run = await this.prisma.payrollRun.findFirst({
      where: { id, restaurantId },
      include: {
        payslips: {
          include: { employee: { select: employeeSelect } },
          orderBy: [
            { employee: { designation: 'asc' } },
            { employee: { fullName: 'asc' } },
          ],
        },
        restaurant: {
          select: {
            name: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            mobileNumber: true,
            logoUrl: true,
          },
        },
      },
    });
    if (!run) throw new NotFoundException('Payroll run not found.');

    const { to } = monthRange(run.periodMonth);
    const lastDay = formatDateOnly(new Date(to.getTime() - 86_400_000));
    const monthEnded = todayDateOnly() >= lastDay;

    let stale = false;
    if (run.status === PayrollRunStatus.DRAFT) {
      const fresh = await this.computeRun(
        restaurantId,
        run.periodMonth,
        this.overridesFrom(run.payslips),
      );
      stale =
        this.fingerprintComputed(fresh) !==
        this.fingerprintStored(run.payslips);
    }

    const payslips = run.payslips.map((p) => ({
      ...p,
      breakdown: parseBreakdown(p.breakdown),
    }));
    const blockers = payslips.flatMap((p) =>
      (p.breakdown?.blockers ?? []).map((b) => `${p.employee.fullName}: ${b}`),
    );
    if (run.status === PayrollRunStatus.DRAFT && !monthEnded) {
      blockers.unshift(
        `${formatPeriodMonth(run.periodMonth)} hasn’t ended yet. Payroll can be finalized from ${lastDay}.`,
      );
    }
    const totalEmployeeEpf = payslips.reduce(
      (s, p) => s.add(p.epfEmployee),
      ZERO,
    );

    return {
      ...run,
      payslips,
      totalEmployeeEpf,
      epfEtfTotal: totalEmployeeEpf.add(run.totalEmployerEpf).add(run.totalEtf),
      paidCount: payslips.filter((p) => p.paidAt).length,
      stale,
      monthEnded,
      blockers,
      canFinalize:
        run.status === PayrollRunStatus.DRAFT &&
        !stale &&
        blockers.length === 0,
    };
  }

  async deleteDraft(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const deleted = await this.prisma.payrollRun.deleteMany({
      where: { id, restaurantId, status: PayrollRunStatus.DRAFT },
    });
    if (deleted.count === 0) {
      throw new ConflictException('Only a draft payroll run can be deleted.');
    }
    return { id, deleted: true };
  }

  /** Override the advance recovery or add a note on one payslip (Draft only). */
  async updatePayslip(
    actor: AuthUser,
    runId: string,
    payslipId: string,
    dto: UpdatePayslipDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const run = await this.prisma.payrollRun.findFirst({
      where: { id: runId, restaurantId },
      include: {
        payslips: {
          select: { id: true, employeeId: true, note: true, breakdown: true },
        },
      },
    });
    if (!run) throw new NotFoundException('Payroll run not found.');
    if (run.status !== PayrollRunStatus.DRAFT) {
      throw new ConflictException('Only a draft payroll can be edited.');
    }
    const target = run.payslips.find((p) => p.id === payslipId);
    if (!target) throw new NotFoundException('Payslip not found.');

    const overrides = this.overridesFrom(run.payslips);
    const current = overrides.get(target.employeeId) ?? {
      recoveryOverride: null,
      note: null,
    };
    overrides.set(target.employeeId, {
      recoveryOverride:
        dto.advanceRecovery === undefined
          ? current.recoveryOverride
          : dto.advanceRecovery === null
            ? null
            : new D(dto.advanceRecovery.toFixed(2)),
      note: dto.note === undefined ? current.note : dto.note,
    });

    const computed = await this.computeRun(
      restaurantId,
      run.periodMonth,
      overrides,
    );
    await this.saveDraft(restaurantId, run.id, run.periodMonth, computed);
    return this.getRun(actor, run.id);
  }

  /**
   * Locks the month. Recomputes first: if anything changed since the draft
   * was generated, the draft is updated and the admin is asked to review it.
   * Then, in one transaction: freezes the payslips, adds each recovery to its
   * advance (guarded against concurrent changes), stamps the month's
   * attendance and adjustments with this run, and marks the run FINALIZED.
   */
  async finalize(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const run = await this.prisma.payrollRun.findFirst({
      where: { id, restaurantId },
      include: {
        payslips: {
          select: {
            employeeId: true,
            note: true,
            breakdown: true,
            gross: true,
            net: true,
            advanceRecovery: true,
            epfEmployee: true,
            epfEmployer: true,
            etf: true,
            otherDeductions: true,
          },
        },
      },
    });
    if (!run) throw new NotFoundException('Payroll run not found.');
    if (run.status !== PayrollRunStatus.DRAFT) {
      throw new ConflictException('This payroll is already finalized.');
    }
    const { from, to } = monthRange(run.periodMonth);
    const lastDay = formatDateOnly(new Date(to.getTime() - 86_400_000));
    if (todayDateOnly() < lastDay) {
      throw new BadRequestException(
        `${formatPeriodMonth(run.periodMonth)} hasn’t ended yet. Payroll can be finalized from ${lastDay}.`,
      );
    }

    const computed = await this.computeRun(
      restaurantId,
      run.periodMonth,
      this.overridesFrom(run.payslips),
    );
    if (
      this.fingerprintComputed(computed) !==
      this.fingerprintStored(run.payslips)
    ) {
      await this.saveDraft(restaurantId, run.id, run.periodMonth, computed);
      throw new ConflictException(
        'Attendance, advances, adjustments or settings changed since this draft was generated. The draft has been updated: review it, then finalize again.',
      );
    }

    const blockers = computed.flatMap((c) =>
      c.result.blockers.map((b) => `${c.employee.fullName}: ${b}`),
    );
    if (blockers.length) {
      throw new BadRequestException(
        `Fix these before finalizing: ${blockers.join(' ')}`,
      );
    }

    const employeeIds = computed.map((c) => c.employee.id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.payrollRun.updateMany({
        where: { id: run.id, status: PayrollRunStatus.DRAFT },
        data: {
          status: PayrollRunStatus.FINALIZED,
          finalizedAt: new Date(),
          finalizedById: actor.sub,
          ...this.totals(computed),
        },
      });
      if (locked.count !== 1) {
        throw new ConflictException(
          'This payroll was finalized by someone else.',
        );
      }

      await tx.payslip.deleteMany({ where: { payrollRunId: run.id } });
      await tx.payslip.createMany({
        data: computed.map((c) =>
          this.toPayslipRow(restaurantId, run.id, run.periodMonth, c),
        ),
      });

      for (const c of computed) {
        for (const rec of c.result.recoveries) {
          const prior = c.priorRecovered.get(rec.advanceId) ?? ZERO;
          const advance = await tx.employeeAdvance.findUniqueOrThrow({
            where: { id: rec.advanceId },
            select: { amount: true },
          });
          const next = prior.add(rec.amount);
          const updated = await tx.employeeAdvance.updateMany({
            where: {
              id: rec.advanceId,
              restaurantId,
              recoveredAmount: { equals: prior },
            },
            data: {
              recoveredAmount: next,
              isSettled: next.gte(advance.amount),
            },
          });
          if (updated.count !== 1) {
            throw new ConflictException(
              'An advance changed while finalizing. Reload and try again.',
            );
          }
        }
      }

      await tx.attendanceRecord.updateMany({
        where: {
          restaurantId,
          employeeId: { in: employeeIds },
          date: { gte: from, lt: to },
        },
        data: { payrollRunId: run.id },
      });
      await tx.payrollAdjustment.updateMany({
        where: {
          restaurantId,
          periodMonth: run.periodMonth,
          payrollRunId: null,
        },
        data: { payrollRunId: run.id },
      });
    }, TX_OPTIONS);

    return this.getRun(actor, run.id);
  }

  /** Register session to pay cash from; must be open. */
  private async openRegisterAccount(restaurantId: string, registerId?: string) {
    const account = await this.prisma.registerAccount.findFirst({
      where: {
        restaurantId,
        registerId,
        closedAt: null,
        register: { isActive: true },
      },
      select: { id: true, registerId: true },
    });
    if (!account) {
      throw new BadRequestException(
        'That register is not open. Choose an open register, or pay by bank.',
      );
    }
    return account;
  }

  /**
   * Marks payslips paid. Each gets one "Salaries" expense for its net (cash
   * on an open register session, or bank/other). Payslips already paid are
   * skipped, so a retry or double-tap never pays twice. The run becomes PAID
   * once every payslip is paid.
   */
  async pay(actor: AuthUser, runId: string, dto: PayPayslipsDto) {
    const restaurantId = this.requireRestaurant(actor);
    const run = await this.prisma.payrollRun.findFirst({
      where: { id: runId, restaurantId },
      include: {
        payslips: {
          include: {
            employee: { select: { fullName: true, employeeCode: true } },
          },
        },
      },
    });
    if (!run) throw new NotFoundException('Payroll run not found.');
    if (run.status === PayrollRunStatus.DRAFT) {
      throw new BadRequestException('Finalize the payroll before paying it.');
    }

    const requested = new Set(dto.payslipIds);
    const selected = run.payslips.filter((p) => requested.has(p.id));
    if (selected.length !== requested.size) {
      throw new BadRequestException(
        'One or more payslips are not in this run.',
      );
    }
    const toPay = selected.filter((p) => !p.paidAt);
    if (toPay.length === 0) return this.getRun(actor, run.id);

    const account =
      dto.source === AdvanceSource.REGISTER_CASH
        ? await this.openRegisterAccount(restaurantId, dto.registerId)
        : null;
    const label = formatPeriodMonth(run.periodMonth);
    const paidAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      const categoryId = await resolvePayrollCategoryId(
        tx,
        restaurantId,
        'salary',
      );
      for (const p of toPay) {
        const expense = p.net.gt(0)
          ? await tx.expense.create({
              data: {
                restaurantId,
                expenseDate: paidAt,
                payeeName: p.employee.fullName,
                description: `Salary ${label} — ${p.employee.employeeCode}`,
                categoryId,
                paymentMethod: PAYMENT_METHOD_FOR_SOURCE[dto.source],
                amount: p.net,
                createdByUserId: actor.sub,
                source: ExpenseSource.PAYROLL,
                registerId: account?.registerId ?? null,
                registerAccountId: account?.id ?? null,
              },
              select: { id: true },
            })
          : null;
        const marked = await tx.payslip.updateMany({
          where: { id: p.id, paidAt: null },
          data: {
            paidAt,
            paidSource: dto.source,
            expenseId: expense?.id ?? null,
          },
        });
        if (marked.count !== 1) {
          // Paid by a concurrent request: roll back this whole batch.
          throw new ConflictException(
            `${p.employee.fullName}'s salary was just paid by someone else. Reload and try again.`,
          );
        }
      }
      const unpaid = await tx.payslip.count({
        where: { payrollRunId: run.id, paidAt: null },
      });
      if (unpaid === 0) {
        await tx.payrollRun.update({
          where: { id: run.id },
          data: { status: PayrollRunStatus.PAID },
        });
      }
    }, TX_OPTIONS);

    return this.getRun(actor, run.id);
  }

  /**
   * Records the month's EPF/ETF payment to the funds as one "EPF & ETF"
   * expense: employee 8% (withheld from salaries) + employer 12% + ETF 3%.
   */
  async epfEtfPaid(actor: AuthUser, runId: string, dto: EpfEtfPaidDto) {
    const restaurantId = this.requireRestaurant(actor);
    const run = await this.prisma.payrollRun.findFirst({
      where: { id: runId, restaurantId },
      include: { payslips: { select: { epfEmployee: true } } },
    });
    if (!run) throw new NotFoundException('Payroll run not found.');
    if (run.status === PayrollRunStatus.DRAFT) {
      throw new BadRequestException('Finalize the payroll first.');
    }
    if (run.epfEtfPaidAt) return this.getRun(actor, run.id);

    const amount = run.payslips
      .reduce((s, p) => s.add(p.epfEmployee), ZERO)
      .add(run.totalEmployerEpf)
      .add(run.totalEtf);
    if (amount.lte(0)) {
      throw new BadRequestException('No EPF or ETF is due for this month.');
    }
    const account =
      dto.source === AdvanceSource.REGISTER_CASH
        ? await this.openRegisterAccount(restaurantId, dto.registerId)
        : null;

    await this.prisma.$transaction(async (tx) => {
      const categoryId = await resolvePayrollCategoryId(
        tx,
        restaurantId,
        'epfEtf',
      );
      const expense = await tx.expense.create({
        data: {
          restaurantId,
          expenseDate: new Date(),
          payeeName: 'EPF / ETF',
          description: `EPF & ETF ${formatPeriodMonth(run.periodMonth)}`,
          categoryId,
          paymentMethod: PAYMENT_METHOD_FOR_SOURCE[dto.source],
          amount,
          createdByUserId: actor.sub,
          source: ExpenseSource.PAYROLL,
          registerId: account?.registerId ?? null,
          registerAccountId: account?.id ?? null,
        },
        select: { id: true },
      });
      const marked = await tx.payrollRun.updateMany({
        where: { id: run.id, epfEtfPaidAt: null },
        data: { epfEtfPaidAt: new Date(), epfEtfExpenseId: expense.id },
      });
      if (marked.count !== 1) {
        throw new ConflictException(
          'EPF/ETF for this month was already recorded.',
        );
      }
    }, TX_OPTIONS);
    return this.getRun(actor, run.id);
  }

  /** One payslip with everything the print template needs. */
  async getPayslip(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const payslip = await this.prisma.payslip.findFirst({
      where: { id, restaurantId },
      include: {
        employee: { select: employeeSelect },
        payrollRun: {
          select: {
            id: true,
            status: true,
            periodMonth: true,
            finalizedAt: true,
          },
        },
        restaurant: {
          select: {
            name: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            mobileNumber: true,
            logoUrl: true,
          },
        },
      },
    });
    if (!payslip) throw new NotFoundException('Payslip not found.');
    return { ...payslip, breakdown: parseBreakdown(payslip.breakdown) };
  }
}
