import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdvanceRecoveryMode,
  AdvanceSource,
  ExpenseSource,
  Prisma,
} from '@prisma/client';
import { isEmployedOn } from '../attendance/attendance.rules';
import type { AuthUser } from '../common/types/auth-user.type';
import {
  formatDateOnly,
  toDateOnly,
  todayDateOnly,
} from '../employees/date-only';
import {
  PAYMENT_METHOD_FOR_SOURCE,
  resolvePayrollCategoryId,
} from '../payroll/payroll-expense';
import { formatPeriodMonth, isPeriodLocked } from '../payroll/period-lock';
import { PrismaService } from '../prisma/prisma.service';
import {
  expectedRegisterCash,
  lockRegisterForCashPayment,
} from '../registers/register-cash';
import { CreateAdvanceDto, ListAdvancesQueryDto } from './dto/advance.dto';

/** Neon pooler latency: the default 5 s interactive-transaction timeout is tight. */
const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

const advanceInclude = {
  employee: {
    select: { id: true, employeeCode: true, fullName: true, designation: true },
  },
} satisfies Prisma.EmployeeAdvanceInclude;

type AdvanceWithEmployee = Prisma.EmployeeAdvanceGetPayload<{
  include: typeof advanceInclude;
}>;

@Injectable()
export class AdvancesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private toView(
    advance: AdvanceWithEmployee,
    registerNames: Map<string, string>,
  ) {
    return {
      ...advance,
      date: formatDateOnly(advance.date),
      balance: advance.amount.sub(advance.recoveredAmount),
      registerName: advance.registerId
        ? (registerNames.get(advance.registerId) ?? null)
        : null,
    };
  }

  private async registerNames(restaurantId: string, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return new Map<string, string>();
    const rows = await this.prisma.register.findMany({
      where: { restaurantId, id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** Registers with an open session, i.e. where cash can be paid out now. */
  async openRegisters(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const accounts = await this.prisma.registerAccount.findMany({
      where: { restaurantId, closedAt: null, register: { isActive: true } },
      select: {
        id: true,
        registerId: true,
        openedAt: true,
        openingBalance: true,
        register: { select: { id: true, name: true } },
        openedBy: { select: { name: true } },
      },
      orderBy: { register: { name: 'asc' } },
    });
    return Promise.all(
      accounts.map(async (a) => ({
        registerId: a.register.id,
        name: a.register.name,
        openedAt: a.openedAt,
        openedBy: a.openedBy.name,
        // Shown in the pickers; the payment itself re-checks under a lock.
        cashInDrawer: await expectedRegisterCash(this.prisma, a),
      })),
    );
  }

  async list(actor: AuthUser, query: ListAdvancesQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const advances = await this.prisma.employeeAdvance.findMany({
      where: {
        restaurantId,
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.open !== undefined ? { isSettled: !query.open } : {}),
      },
      include: advanceInclude,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    const names = await this.registerNames(
      restaurantId,
      advances.map((a) => a.registerId),
    );
    return advances.map((a) => this.toView(a, names));
  }

  /**
   * Records an advance and its Expense ("Salary advances", source PAYROLL)
   * in one transaction. Cash from a register is a CASH expense on that
   * register's open session, so the register close counts it; bank and
   * other payments don't touch any register.
   */
  async create(actor: AuthUser, dto: CreateAdvanceDto) {
    const restaurantId = this.requireRestaurant(actor);

    if (dto.idempotencyKey) {
      const replay = await this.findReplay(restaurantId, dto);
      if (replay) return replay;
    }

    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, restaurantId },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        joinDate: true,
        leaveDate: true,
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found.');
    }

    let day: Date;
    try {
      day = toDateOnly(dto.date);
    } catch {
      throw new BadRequestException('date must be a valid date (YYYY-MM-DD).');
    }
    const dayStr = formatDateOnly(day);
    const today = todayDateOnly();
    if (dayStr > today) {
      throw new BadRequestException("An advance can't be dated in the future.");
    }
    if (!isEmployedOn(employee, day)) {
      throw new BadRequestException(
        `${employee.fullName} was not employed on ${dayStr}.`,
      );
    }
    const periodMonth = dayStr.slice(0, 7);
    if (await isPeriodLocked(this.prisma, restaurantId, periodMonth)) {
      throw new ConflictException(
        `Payroll for ${formatPeriodMonth(periodMonth)} is finalized. Date the advance in an open month.`,
      );
    }

    const recoveryMode =
      dto.recoveryMode ?? AdvanceRecoveryMode.FULL_NEXT_PAYROLL;
    let installmentAmount: Prisma.Decimal | null = null;
    if (recoveryMode === AdvanceRecoveryMode.MONTHLY_INSTALLMENT) {
      if (!dto.installmentAmount) {
        throw new BadRequestException(
          'Enter the amount to recover each month.',
        );
      }
      if (dto.installmentAmount > dto.amount) {
        throw new BadRequestException(
          'The monthly installment cannot be more than the advance.',
        );
      }
      installmentAmount = new Prisma.Decimal(dto.installmentAmount.toFixed(2));
    }

    let registerId: string | null = null;
    let registerAccountId: string | null = null;
    if (dto.source === AdvanceSource.REGISTER_CASH && dayStr !== today) {
      throw new BadRequestException(
        'Cash from a register can only be recorded for today. Use Bank or Other for an earlier date.',
      );
    }

    const amount = new Prisma.Decimal(dto.amount.toFixed(2));
    // Cash leaves the drawer now; bank/other uses midday Sri Lanka time on
    // the chosen date so date-range reports put it on the right day.
    const expenseDate =
      dto.source === AdvanceSource.REGISTER_CASH
        ? new Date()
        : new Date(`${dayStr}T12:00:00+05:30`);

    try {
      const advance = await this.prisma.$transaction(async (tx) => {
        if (dto.source === AdvanceSource.REGISTER_CASH) {
          // Open session, locked, with enough cash in the drawer.
          const account = await lockRegisterForCashPayment(
            tx,
            restaurantId,
            dto.registerId,
            amount,
          );
          registerId = account.registerId;
          registerAccountId = account.id;
        }
        const categoryId = await resolvePayrollCategoryId(
          tx,
          restaurantId,
          'advance',
        );
        const expense = await tx.expense.create({
          data: {
            restaurantId,
            expenseDate,
            payeeName: employee.fullName,
            description: `Salary advance — ${employee.employeeCode}${dto.reason ? `: ${dto.reason}` : ''}`,
            categoryId,
            paymentMethod: PAYMENT_METHOD_FOR_SOURCE[dto.source],
            amount,
            createdByUserId: actor.sub,
            source: ExpenseSource.PAYROLL,
            registerId,
            registerAccountId,
          },
          select: { id: true },
        });
        return tx.employeeAdvance.create({
          data: {
            restaurantId,
            employeeId: employee.id,
            date: day,
            amount,
            reason: dto.reason ?? null,
            source: dto.source,
            registerId,
            expenseId: expense.id,
            recoveryMode,
            installmentAmount,
            idempotencyKey: dto.idempotencyKey ?? null,
            createdByUserId: actor.sub,
          },
          include: advanceInclude,
        });
      }, TX_OPTIONS);

      const names = await this.registerNames(restaurantId, [registerId]);
      return this.toView(advance, names);
    } catch (error) {
      // Two identical requests raced past the replay check: the unique
      // (restaurantId, idempotencyKey) index let only one through.
      if (
        dto.idempotencyKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const replay = await this.findReplay(restaurantId, dto);
        if (replay) return replay;
      }
      throw error;
    }
  }

  private async findReplay(restaurantId: string, dto: CreateAdvanceDto) {
    const existing = await this.prisma.employeeAdvance.findUnique({
      where: {
        restaurantId_idempotencyKey: {
          restaurantId,
          idempotencyKey: dto.idempotencyKey!,
        },
      },
      include: advanceInclude,
    });
    if (!existing) return null;
    if (
      existing.employeeId !== dto.employeeId ||
      !existing.amount.equals(new Prisma.Decimal(dto.amount.toFixed(2)))
    ) {
      throw new ConflictException(
        'This request was already used for a different advance. Reload and try again.',
      );
    }
    const names = await this.registerNames(restaurantId, [existing.registerId]);
    return this.toView(existing, names);
  }

  /**
   * Voids an advance entered by mistake and deletes its expense. Refused once
   * any of it has been recovered, when its month's payroll is finalized, or
   * when the register session it was paid from has closed (that session's
   * cash count is already final).
   */
  async void(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const advance = await this.prisma.employeeAdvance.findFirst({
      where: { id, restaurantId },
    });
    if (!advance) {
      throw new NotFoundException('Advance not found.');
    }
    if (advance.recoveredAmount.gt(0)) {
      throw new BadRequestException(
        'Part of this advance has already been recovered from salary, so it can’t be voided.',
      );
    }
    const periodMonth = formatDateOnly(advance.date).slice(0, 7);
    if (await isPeriodLocked(this.prisma, restaurantId, periodMonth)) {
      throw new ConflictException(
        `Payroll for ${formatPeriodMonth(periodMonth)} is finalized, so this advance can’t be voided.`,
      );
    }

    const expense = advance.expenseId
      ? await this.prisma.expense.findFirst({
          where: { id: advance.expenseId, restaurantId },
          select: {
            id: true,
            registerAccount: { select: { closedAt: true } },
          },
        })
      : null;
    if (expense?.registerAccount?.closedAt) {
      throw new BadRequestException(
        'The register session this cash came from is already closed, so the advance can’t be voided. Ask the employee to return the cash and record it as a cash-in, or keep the advance and let payroll recover it.',
      );
    }

    await this.prisma.$transaction([
      this.prisma.employeeAdvance.delete({ where: { id: advance.id } }),
      ...(expense
        ? [this.prisma.expense.delete({ where: { id: expense.id } })]
        : []),
    ]);
    return { id: advance.id, voided: true };
  }
}
