import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceStatus,
  EmployeeStatus,
  EmploymentType,
  PayType,
  Prisma,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import {
  formatDateOnly,
  monthRange,
  toDateOnly,
  todayDateOnly,
} from './date-only';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { ListEmployeesQueryDto } from './dto/list-employees-query.dto';
import { ResignEmployeeDto } from './dto/resign-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';

/** National minimum monthly wage from January 2026 (Rs.). Warning only. */
export const MINIMUM_MONTHLY_WAGE = 30000;

const ZERO = new Prisma.Decimal(0);

export const formatEmployeeCode = (sequence: number): string =>
  `EMP-${String(sequence).padStart(4, '0')}`;

@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private parseDate(value: string, field: string): Date {
    try {
      return toDateOnly(value);
    } catch {
      throw new BadRequestException(
        `${field} must be a valid date (YYYY-MM-DD).`,
      );
    }
  }

  /** Scoped lookup: an id from another restaurant is a 404, never a leak. */
  private async findOwned(restaurantId: string, id: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, restaurantId },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found.');
    }
    return employee;
  }

  /** Outstanding advance balance per employee (amount − recovered, open only). */
  private async advanceBalances(
    restaurantId: string,
    employeeIds?: string[],
  ): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.prisma.employeeAdvance.groupBy({
      by: ['employeeId'],
      where: {
        restaurantId,
        isSettled: false,
        ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
      },
      _sum: { amount: true, recoveredAmount: true },
    });
    return new Map(
      rows.map((r) => [
        r.employeeId,
        (r._sum.amount ?? ZERO).sub(r._sum.recoveredAmount ?? ZERO),
      ]),
    );
  }

  private minimumWageWarning(employee: {
    payType: PayType;
    employmentType: EmploymentType;
    basicRate: Prisma.Decimal;
  }): string | null {
    if (
      employee.payType === PayType.MONTHLY &&
      employee.employmentType !== EmploymentType.CASUAL &&
      employee.basicRate.lt(MINIMUM_MONTHLY_WAGE)
    ) {
      return `Monthly basic is below the national minimum wage (Rs. ${MINIMUM_MONTHLY_WAGE.toLocaleString('en-LK')}).`;
    }
    return null;
  }

  async list(actor: AuthUser, query: ListEmployeesQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const where: Prisma.EmployeeWhereInput = { restaurantId };
    if (query.status) where.status = query.status;
    if (query.designation) {
      where.designation = { equals: query.designation, mode: 'insensitive' };
    }
    if (query.q) {
      const q = query.q;
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { employeeCode: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { nic: { contains: q, mode: 'insensitive' } },
      ];
    }

    const employees = await this.prisma.employee.findMany({
      where,
      orderBy: [{ status: 'asc' }, { fullName: 'asc' }],
    });
    const balances = await this.advanceBalances(
      restaurantId,
      employees.map((e) => e.id),
    );
    return employees.map((e) => ({
      ...e,
      advanceBalance: balances.get(e.id) ?? ZERO,
    }));
  }

  /** Distinct designations in use, for the list filter and the form's suggestions. */
  async designations(actor: AuthUser): Promise<string[]> {
    const restaurantId = this.requireRestaurant(actor);
    const rows = await this.prisma.employee.findMany({
      where: { restaurantId },
      distinct: ['designation'],
      select: { designation: true },
      orderBy: { designation: 'asc' },
    });
    return rows.map((r) => r.designation);
  }

  async getById(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    return this.findOwned(restaurantId, id);
  }

  async create(actor: AuthUser, dto: CreateEmployeeDto) {
    const restaurantId = this.requireRestaurant(actor);
    const joinDate = this.parseDate(dto.joinDate, 'joinDate');

    const employee = await this.prisma.$transaction(async (tx) => {
      // Atomic per-restaurant counter: two admins adding staff at once still
      // get different codes.
      const settings = await tx.payrollSettings.upsert({
        where: { restaurantId },
        create: { restaurantId, employeeSequence: 1 },
        update: { employeeSequence: { increment: 1 } },
        select: { employeeSequence: true },
      });

      return tx.employee.create({
        data: {
          restaurantId,
          employeeCode: formatEmployeeCode(settings.employeeSequence),
          fullName: dto.fullName,
          designation: dto.designation,
          employmentType: dto.employmentType ?? EmploymentType.PERMANENT,
          joinDate,
          payType: dto.payType,
          basicRate: new Prisma.Decimal(dto.basicRate.toFixed(2)),
          epfEnabled: dto.epfEnabled ?? false,
          epfNumber: dto.epfNumber ?? null,
          nic: dto.nic ?? null,
          phone: dto.phone ?? null,
          address: dto.address ?? null,
          photoUrl: dto.photoUrl ?? null,
          bankName: dto.bankName ?? null,
          bankAccountNo: dto.bankAccountNo ?? null,
          emergencyName: dto.emergencyName ?? null,
          emergencyPhone: dto.emergencyPhone ?? null,
          notes: dto.notes ?? null,
          createdByUserId: actor.sub,
        },
      });
    });

    return { ...employee, warnings: this.warningsFor(employee) };
  }

  async update(actor: AuthUser, id: string, dto: UpdateEmployeeDto) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.findOwned(restaurantId, id);

    const data: Prisma.EmployeeUpdateInput = {};
    if (dto.fullName !== undefined) data.fullName = dto.fullName;
    if (dto.designation !== undefined) data.designation = dto.designation;
    if (dto.employmentType !== undefined)
      data.employmentType = dto.employmentType;
    if (dto.payType !== undefined) data.payType = dto.payType;
    if (dto.basicRate !== undefined) {
      data.basicRate = new Prisma.Decimal(dto.basicRate.toFixed(2));
    }
    if (dto.epfEnabled !== undefined) data.epfEnabled = dto.epfEnabled;
    if (dto.joinDate !== undefined) {
      const joinDate = this.parseDate(dto.joinDate, 'joinDate');
      if (existing.leaveDate && joinDate > existing.leaveDate) {
        throw new BadRequestException(
          'Join date cannot be after the leaving date.',
        );
      }
      data.joinDate = joinDate;
    }
    for (const key of [
      'epfNumber',
      'nic',
      'phone',
      'address',
      'photoUrl',
      'bankName',
      'bankAccountNo',
      'emergencyName',
      'emergencyPhone',
      'notes',
    ] as const) {
      if (dto[key] !== undefined) data[key] = dto[key];
    }

    // Pay changes apply to payroll runs generated from now on. Finalized
    // payslips keep the rate they were frozen with.
    const employee = await this.prisma.employee.update({
      where: { id: existing.id },
      data,
    });
    return { ...employee, warnings: this.warningsFor(employee) };
  }

  async resign(actor: AuthUser, id: string, dto: ResignEmployeeDto) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.findOwned(restaurantId, id);
    if (existing.status !== EmployeeStatus.ACTIVE) {
      throw new BadRequestException('This employee has already left.');
    }
    const leaveDate = this.parseDate(dto.leaveDate, 'leaveDate');
    if (leaveDate < existing.joinDate) {
      throw new BadRequestException(
        'Leaving date cannot be before the join date.',
      );
    }

    const status = dto.status ?? EmployeeStatus.RESIGNED;
    const noteLine = `${formatDateOnly(leaveDate)}: ${
      status === EmployeeStatus.TERMINATED ? 'Terminated' : 'Resigned'
    }${dto.reason ? ` — ${dto.reason}` : ''}`;

    const employee = await this.prisma.employee.update({
      where: { id: existing.id },
      data: {
        status,
        leaveDate,
        notes: existing.notes ? `${existing.notes}\n${noteLine}` : noteLine,
      },
    });
    const balances = await this.advanceBalances(restaurantId, [employee.id]);
    return {
      ...employee,
      // The final payslip recovers this up to net pay; anything left stays on
      // the profile for the owner to settle by hand.
      outstandingAdvance: balances.get(employee.id) ?? ZERO,
    };
  }

  /** Undo a resignation entered by mistake, or re-hire. */
  async reinstate(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.findOwned(restaurantId, id);
    if (existing.status === EmployeeStatus.ACTIVE) {
      throw new BadRequestException('This employee is already active.');
    }
    return this.prisma.employee.update({
      where: { id: existing.id },
      data: { status: EmployeeStatus.ACTIVE, leaveDate: null },
    });
  }

  /**
   * Profile page data: the employee, this month's attendance totals, open
   * advances with balances and the latest payslips. Attendance, advances and
   * payslips stay empty until later phases add data entry for them.
   */
  async summary(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const employee = await this.findOwned(restaurantId, id);
    const periodMonth = todayDateOnly().slice(0, 7);
    const { from, to } = monthRange(periodMonth);

    const [attendance, openAdvances, payslips] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({
        by: ['status'],
        where: { restaurantId, employeeId: id, date: { gte: from, lt: to } },
        _count: { _all: true },
        _sum: { otHours: true },
      }),
      this.prisma.employeeAdvance.findMany({
        where: { restaurantId, employeeId: id, isSettled: false },
        orderBy: { date: 'asc' },
      }),
      this.prisma.payslip.findMany({
        where: { restaurantId, employeeId: id },
        orderBy: { periodMonth: 'desc' },
        take: 6,
        select: {
          id: true,
          payrollRunId: true,
          periodMonth: true,
          gross: true,
          net: true,
          paidAt: true,
          paidSource: true,
        },
      }),
    ]);

    const attendanceTotals = Object.fromEntries(
      Object.values(AttendanceStatus).map((s) => [s, 0]),
    ) as Record<AttendanceStatus, number>;
    let otHours = ZERO;
    for (const row of attendance) {
      attendanceTotals[row.status] = row._count._all;
      otHours = otHours.add(row._sum.otHours ?? ZERO);
    }

    const advances = openAdvances.map((a) => ({
      ...a,
      balance: a.amount.sub(a.recoveredAmount),
    }));
    const advanceBalance = advances.reduce(
      (sum, a) => sum.add(a.balance),
      ZERO,
    );

    return {
      employee,
      warnings: this.warningsFor(employee),
      attendance: { periodMonth, totals: attendanceTotals, otHours },
      advances,
      advanceBalance,
      payslips,
    };
  }

  private warningsFor(employee: {
    payType: PayType;
    employmentType: EmploymentType;
    basicRate: Prisma.Decimal;
    epfEnabled: boolean;
    epfNumber: string | null;
  }): string[] {
    const warnings: string[] = [];
    const wage = this.minimumWageWarning(employee);
    if (wage) warnings.push(wage);
    if (employee.epfEnabled && !employee.epfNumber) {
      warnings.push('EPF is on but no EPF number is recorded.');
    }
    return warnings;
  }
}
