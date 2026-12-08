import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ExpenseSource, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { CreateExpenseCategoryDto } from './dto/create-expense-category.dto';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { UpdateExpenseCategoryDto } from './dto/update-expense-category.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import {
  DEFAULT_EXPENSE_CATEGORY_NAMES,
  resolveExpenseCategoryName,
} from './expense-category.util';

const expenseInclude = {
  category: { select: { id: true, name: true, status: true } },
  createdBy: { select: { id: true, name: true } },
  register: { select: { id: true, name: true } },
} satisfies Prisma.ExpenseInclude;

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private async ensureDefaultCategories(restaurantId: string) {
    const count = await this.prisma.expenseCategory.count({
      where: { restaurantId },
    });
    if (count > 0) {
      return;
    }

    await this.prisma.expenseCategory.createMany({
      data: DEFAULT_EXPENSE_CATEGORY_NAMES.map((name) => ({
        restaurantId,
        name,
      })),
      skipDuplicates: true,
    });
  }

  private async findCategoryByName(restaurantId: string, name: string) {
    return this.prisma.expenseCategory.findFirst({
      where: {
        restaurantId,
        name: { equals: name, mode: 'insensitive' },
      },
    });
  }

  private async resolveCategoryId(
    restaurantId: string,
    dto: { categoryId?: string; category?: string },
    options: {
      required: boolean;
      requireActive: boolean;
      allowInactiveId?: string;
    },
  ): Promise<string | undefined> {
    const categoryId = dto.categoryId?.trim();
    if (categoryId) {
      const category = await this.prisma.expenseCategory.findFirst({
        where: { id: categoryId, restaurantId },
      });
      if (!category) {
        throw new NotFoundException('Expense category not found.');
      }
      if (
        options.requireActive &&
        !category.status &&
        category.id !== options.allowInactiveId
      ) {
        throw new BadRequestException(
          'This expense category is inactive. Choose an active category.',
        );
      }
      return category.id;
    }

    const rawName = dto.category?.trim();
    if (rawName) {
      const name = resolveExpenseCategoryName(rawName);
      const category = await this.findCategoryByName(restaurantId, name);
      if (!category) {
        throw new NotFoundException('Expense category not found.');
      }
      if (
        options.requireActive &&
        !category.status &&
        category.id !== options.allowInactiveId
      ) {
        throw new BadRequestException(
          'This expense category is inactive. Choose an active category.',
        );
      }
      return category.id;
    }

    if (options.required) {
      throw new BadRequestException(
        'categoryId is required. Send a managed expense category id.',
      );
    }
    return undefined;
  }

  async listCategories(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    await this.ensureDefaultCategories(restaurantId);
    return this.prisma.expenseCategory.findMany({
      where: { restaurantId },
      include: { _count: { select: { expenses: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async createCategory(actor: AuthUser, dto: CreateExpenseCategoryDto) {
    const restaurantId = this.requireRestaurant(actor);
    await this.ensureDefaultCategories(restaurantId);

    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('Category name is required.');
    }

    const existing = await this.findCategoryByName(restaurantId, name);
    if (existing) {
      throw new ConflictException(
        'An expense category with this name already exists for this restaurant.',
      );
    }

    try {
      return await this.prisma.expenseCategory.create({
        data: { restaurantId, name },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An expense category with this name already exists for this restaurant.',
        );
      }
      throw error;
    }
  }

  async updateCategory(
    actor: AuthUser,
    id: string,
    dto: UpdateExpenseCategoryDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.expenseCategory.findFirst({
      where: { id, restaurantId },
    });
    if (!existing) {
      throw new NotFoundException('Expense category not found.');
    }

    if (dto.name === undefined && dto.status === undefined) {
      throw new BadRequestException('Send at least one of: name or status.');
    }

    const name = dto.name !== undefined ? dto.name.trim() : undefined;
    if (dto.name !== undefined && !name) {
      throw new BadRequestException('Category name is required.');
    }

    if (name) {
      const duplicate = await this.findCategoryByName(restaurantId, name);
      if (duplicate && duplicate.id !== id) {
        throw new ConflictException(
          'An expense category with this name already exists for this restaurant.',
        );
      }
    }

    try {
      return await this.prisma.expenseCategory.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An expense category with this name already exists for this restaurant.',
        );
      }
      throw error;
    }
  }

  async deleteCategory(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.expenseCategory.findFirst({
      where: { id, restaurantId },
      include: { _count: { select: { expenses: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Expense category not found.');
    }
    if (existing._count.expenses > 0) {
      throw new BadRequestException(
        'Category is in use by one or more expenses.',
      );
    }

    await this.prisma.expenseCategory.delete({ where: { id } });
    return { id, deleted: true };
  }

  async create(actor: AuthUser, dto: CreateExpenseDto) {
    const restaurantId = this.requireRestaurant(actor);
    await this.ensureDefaultCategories(restaurantId);
    const categoryId = await this.resolveCategoryId(restaurantId, dto, {
      required: true,
      requireActive: true,
    });

    let registerAccountId: string | undefined;
    if (dto.paymentMethod === 'CASH') {
      if (!dto.registerId) {
        throw new ForbiddenException(
          'A register must be selected when payment method is CASH.',
        );
      }
      const openAccount = await this.prisma.registerAccount.findFirst({
        where: { registerId: dto.registerId, restaurantId, closedAt: null },
        select: { id: true },
      });
      if (openAccount) {
        registerAccountId = openAccount.id;
      }
    }

    return this.prisma.expense.create({
      data: {
        restaurantId,
        expenseDate: new Date(dto.expenseDate),
        refNo: dto.refNo,
        payeeName: dto.payeeName,
        description: dto.description,
        categoryId: categoryId as string,
        paymentMethod: dto.paymentMethod,
        amount: new Prisma.Decimal(dto.amount.toFixed(2)),
        createdByUserId: actor.sub,
        ...(dto.paymentMethod === 'CASH' && dto.registerId
          ? {
              registerId: dto.registerId,
              registerAccountId,
            }
          : {}),
      },
      include: expenseInclude,
    });
  }

  async list(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    await this.ensureDefaultCategories(restaurantId);
    const expenses = await this.prisma.expense.findMany({
      where: { restaurantId },
      include: {
        ...expenseInclude,
        registerAccount: { select: { closedAt: true } },
      },
      orderBy: { expenseDate: 'desc' },
    });
    const refs = await this.payrollRefs(
      restaurantId,
      expenses
        .filter((e) => e.source === ExpenseSource.PAYROLL)
        .map((e) => e.id),
    );
    return expenses.map((e) => ({ ...e, payrollRef: refs.get(e.id) ?? null }));
  }

  /**
   * Where each payroll expense came from, so the Expenses page can link to
   * the advance or payslip instead of offering edit/delete.
   */
  private async payrollRefs(restaurantId: string, expenseIds: string[]) {
    type Ref = {
      kind: 'ADVANCE' | 'SALARY' | 'EPF_ETF';
      employeeId?: string;
      employeeName?: string;
      payrollRunId?: string;
      periodMonth?: string;
    };
    const refs = new Map<string, Ref>();
    if (!expenseIds.length) return refs;

    const [advances, payslips, runs] = await Promise.all([
      this.prisma.employeeAdvance.findMany({
        where: { restaurantId, expenseId: { in: expenseIds } },
        select: {
          expenseId: true,
          employee: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.payslip.findMany({
        where: { restaurantId, expenseId: { in: expenseIds } },
        select: {
          expenseId: true,
          payrollRunId: true,
          periodMonth: true,
          employee: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.payrollRun.findMany({
        where: { restaurantId, epfEtfExpenseId: { in: expenseIds } },
        select: { id: true, epfEtfExpenseId: true, periodMonth: true },
      }),
    ]);
    for (const a of advances) {
      refs.set(a.expenseId!, {
        kind: 'ADVANCE',
        employeeId: a.employee.id,
        employeeName: a.employee.fullName,
      });
    }
    for (const p of payslips) {
      refs.set(p.expenseId!, {
        kind: 'SALARY',
        employeeId: p.employee.id,
        employeeName: p.employee.fullName,
        payrollRunId: p.payrollRunId,
        periodMonth: p.periodMonth,
      });
    }
    for (const r of runs) {
      refs.set(r.epfEtfExpenseId!, {
        kind: 'EPF_ETF',
        payrollRunId: r.id,
        periodMonth: r.periodMonth,
      });
    }
    return refs;
  }

  /** Payroll expenses mirror an advance or payslip; change those instead. */
  private assertNotPayroll(expense: { source: ExpenseSource }) {
    if (expense.source === ExpenseSource.PAYROLL) {
      throw new BadRequestException(
        'This expense was created by Staff & Payroll and can’t be changed here. Void the advance (or correct the payroll) instead.',
      );
    }
  }

  async update(actor: AuthUser, id: string, dto: UpdateExpenseDto) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.expense.findFirst({
      where: { id, restaurantId },
      select: {
        id: true,
        paymentMethod: true,
        registerId: true,
        categoryId: true,
        source: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Expense not found.');
    }
    this.assertNotPayroll(existing);

    const categoryId = await this.resolveCategoryId(restaurantId, dto, {
      required: false,
      requireActive: true,
      allowInactiveId: existing.categoryId,
    });

    let registerAccountId: string | undefined;
    if (
      dto.paymentMethod === 'CASH' ||
      (existing.paymentMethod === 'CASH' && dto.paymentMethod === undefined)
    ) {
      const targetRegisterId = dto.registerId || existing.registerId;
      if (targetRegisterId) {
        const openAccount = await this.prisma.registerAccount.findFirst({
          where: { registerId: targetRegisterId, restaurantId, closedAt: null },
          select: { id: true },
        });
        if (openAccount) {
          registerAccountId = openAccount.id;
        }
      }
    }

    return this.prisma.expense.update({
      where: { id },
      data: {
        ...(dto.expenseDate !== undefined
          ? { expenseDate: new Date(dto.expenseDate) }
          : {}),
        ...(dto.refNo !== undefined ? { refNo: dto.refNo } : {}),
        ...(dto.payeeName !== undefined ? { payeeName: dto.payeeName } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(categoryId !== undefined ? { categoryId } : {}),
        ...(dto.paymentMethod !== undefined
          ? { paymentMethod: dto.paymentMethod }
          : {}),
        ...(dto.amount !== undefined
          ? { amount: new Prisma.Decimal(dto.amount.toFixed(2)) }
          : {}),
        ...(dto.paymentMethod === 'CASH' || dto.registerId
          ? {
              registerId: dto.registerId,
              registerAccountId,
            }
          : {}),
      },
      include: expenseInclude,
    });
  }

  async remove(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.expense.findFirst({
      where: { id, restaurantId },
      select: { id: true, source: true },
    });
    if (!existing) {
      throw new NotFoundException('Expense not found.');
    }
    this.assertNotPayroll(existing);
    await this.prisma.expense.delete({ where: { id } });
    return { success: true };
  }
}
