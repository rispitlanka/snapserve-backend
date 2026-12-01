import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  AdvanceRecoveryMode,
  AdvanceSource,
  ExpenseSource,
  PayrollRunStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import type { AuthUser } from '../common/types/auth-user.type';
import { toDateOnly, todayDateOnly } from '../employees/date-only';
import { ExpensesService } from '../expenses/expenses.service';
import {
  PAYROLL_CATEGORY_NAMES,
  resolvePayrollCategoryId,
} from '../payroll/payroll-expense';
import { PrismaService } from '../prisma/prisma.service';
import { lockRegisterForCashPayment } from '../registers/register-cash';
import { AdvancesController } from './advances.controller';

// The drawer check itself is tested in register-cash.spec.ts.
jest.mock('../registers/register-cash', () => ({
  lockRegisterForCashPayment: jest.fn(),
  expectedRegisterCash: jest.fn(),
}));
const lockRegister = lockRegisterForCashPayment as jest.Mock;
import { AdvancesService } from './advances.service';

/** First argument of a mock's first call, typed. */
const firstCallArg = <T>(fn: jest.Mock): T =>
  (fn.mock.calls as unknown[][])[0][0] as T;

const admin: AuthUser = {
  sub: 'admin-1',
  role: Role.RESTAURANT_ADMIN,
  restaurantId: 'rest-1',
  registerId: null,
};

const employee = {
  id: 'emp-1',
  employeeCode: 'EMP-0001',
  fullName: 'Kamal Perera',
  joinDate: toDateOnly('2026-01-01'),
  leaveDate: null,
};

const makePrisma = () => {
  const prisma = {
    $transaction: jest.fn(),
    employee: { findFirst: jest.fn() },
    employeeAdvance: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      delete: jest.fn((args: unknown) => args),
    },
    expense: {
      create: jest.fn(),
      findFirst: jest.fn(),
      delete: jest.fn((args: unknown) => args),
    },
    expenseCategory: {
      findFirst: jest.fn(),
      count: jest.fn(),
      createMany: jest.fn(),
      create: jest.fn(),
    },
    payrollSettings: { upsert: jest.fn(), update: jest.fn() },
    payrollRun: { findUnique: jest.fn() },
    registerAccount: { findFirst: jest.fn(), findMany: jest.fn() },
    register: { findMany: jest.fn() },
  };
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: typeof prisma) => unknown)(prisma)
      : Promise.all(arg as unknown[]),
  );
  return prisma;
};

describe('resolvePayrollCategoryId', () => {
  it('reuses the remembered category', async () => {
    const prisma = makePrisma();
    prisma.payrollSettings.upsert.mockResolvedValue({
      advanceCategoryId: 'cat-adv',
    });
    prisma.expenseCategory.findFirst.mockResolvedValue({ id: 'cat-adv' });
    await expect(
      resolvePayrollCategoryId(prisma as never, 'rest-1', 'advance'),
    ).resolves.toBe('cat-adv');
    expect(prisma.expenseCategory.create).not.toHaveBeenCalled();
  });

  it('seeds default categories first when the restaurant has none, then creates its own', async () => {
    const prisma = makePrisma();
    prisma.payrollSettings.upsert.mockResolvedValue({
      advanceCategoryId: null,
    });
    prisma.expenseCategory.count.mockResolvedValue(0);
    prisma.expenseCategory.findFirst.mockResolvedValue(null);
    prisma.expenseCategory.create.mockResolvedValue({ id: 'cat-new' });

    await expect(
      resolvePayrollCategoryId(prisma as never, 'rest-1', 'advance'),
    ).resolves.toBe('cat-new');
    expect(prisma.expenseCategory.createMany).toHaveBeenCalled();
    expect(prisma.expenseCategory.create).toHaveBeenCalledWith({
      data: { restaurantId: 'rest-1', name: PAYROLL_CATEGORY_NAMES.advance },
      select: { id: true },
    });
    expect(prisma.payrollSettings.update).toHaveBeenCalledWith({
      where: { restaurantId: 'rest-1' },
      data: { advanceCategoryId: 'cat-new' },
    });
  });
});

describe('AdvancesService', () => {
  let service: AdvancesService;
  let prisma: ReturnType<typeof makePrisma>;
  const today = todayDateOnly();

  beforeEach(async () => {
    lockRegister.mockReset();
    prisma = makePrisma();
    prisma.employee.findFirst.mockResolvedValue(employee);
    prisma.payrollRun.findUnique.mockResolvedValue(null);
    prisma.payrollSettings.upsert.mockResolvedValue({
      advanceCategoryId: 'cat-adv',
    });
    prisma.expenseCategory.findFirst.mockResolvedValue({ id: 'cat-adv' });
    prisma.expense.create.mockResolvedValue({ id: 'exp-1' });
    prisma.employeeAdvance.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => ({
        id: 'adv-1',
        ...data,
        recoveredAmount: new Prisma.Decimal(0),
        employee,
      }),
    );
    prisma.register.findMany.mockResolvedValue([
      { id: 'reg-1', name: 'Front counter' },
    ]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AdvancesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(AdvancesService);
  });

  const cashAdvance = {
    employeeId: 'emp-1',
    date: today,
    amount: 10000,
    source: AdvanceSource.REGISTER_CASH,
    registerId: 'reg-1',
    reason: 'Medical',
  };

  it('books a register-cash advance as a CASH payroll expense on the open register session', async () => {
    lockRegister.mockResolvedValue({
      id: 'acct-9',
      registerId: 'reg-1',
      registerName: 'Front counter',
    });

    const result = await service.create(admin, cashAdvance);

    // Checked inside the transaction, for the advance amount.
    expect(lockRegister).toHaveBeenCalledTimes(1);
    const [tx, restaurantId, registerId, amount] = lockRegister.mock
      .calls[0] as [unknown, string, string, Prisma.Decimal];
    expect(tx).toBe(prisma);
    expect([restaurantId, registerId, amount.toFixed(2)]).toEqual([
      'rest-1',
      'reg-1',
      '10000.00',
    ]);
    const expense = firstCallArg<{ data: Record<string, unknown> }>(
      prisma.expense.create,
    ).data;
    expect(expense).toMatchObject({
      restaurantId: 'rest-1',
      categoryId: 'cat-adv',
      paymentMethod: 'CASH',
      source: ExpenseSource.PAYROLL,
      registerId: 'reg-1',
      registerAccountId: 'acct-9',
      payeeName: 'Kamal Perera',
      description: 'Salary advance — EMP-0001: Medical',
    });
    expect((expense.amount as Prisma.Decimal).toFixed(2)).toBe('10000.00');

    const advance = firstCallArg<{ data: Record<string, unknown> }>(
      prisma.employeeAdvance.create,
    ).data;
    expect(advance).toMatchObject({
      expenseId: 'exp-1',
      registerId: 'reg-1',
      recoveryMode: AdvanceRecoveryMode.FULL_NEXT_PAYROLL,
      installmentAmount: null,
    });
    expect(result.balance.toFixed(2)).toBe('10000.00');
    expect(result.registerName).toBe('Front counter');
  });

  it('refuses register cash the drawer cannot cover, saving nothing', async () => {
    lockRegister.mockRejectedValue(
      new BadRequestException(
        'Front counter has only Rs. 3000.00 in the drawer, not enough for Rs. 10000.00.',
      ),
    );
    await expect(service.create(admin, cashAdvance)).rejects.toThrow(
      'not enough',
    );
    expect(prisma.expense.create).not.toHaveBeenCalled();
    expect(prisma.employeeAdvance.create).not.toHaveBeenCalled();
  });

  it('refuses register cash for a past date', async () => {
    await expect(
      service.create(admin, { ...cashAdvance, date: '2026-11-01' }),
    ).rejects.toThrow('only be recorded for today');
  });

  it('books a bank advance with no register', async () => {
    await service.create(admin, {
      employeeId: 'emp-1',
      date: '2026-11-20',
      amount: 5000,
      source: AdvanceSource.BANK,
      recoveryMode: AdvanceRecoveryMode.MONTHLY_INSTALLMENT,
      installmentAmount: 1000,
    });
    const expense = firstCallArg<{ data: Record<string, unknown> }>(
      prisma.expense.create,
    ).data;
    expect(expense.paymentMethod).toBe('BANK_TRANSFER');
    expect(expense.registerAccountId).toBeNull();
    expect((expense.expenseDate as Date).toISOString()).toBe(
      '2026-11-20T06:30:00.000Z',
    );
    const advance = firstCallArg<{ data: Record<string, unknown> }>(
      prisma.employeeAdvance.create,
    ).data;
    expect((advance.installmentAmount as Prisma.Decimal).toFixed(2)).toBe(
      '1000.00',
    );
    expect(lockRegister).not.toHaveBeenCalled();
  });

  it('validates installments, dates, employment and month lock', async () => {
    const bank = {
      employeeId: 'emp-1',
      date: '2026-11-20',
      amount: 5000,
      source: AdvanceSource.BANK,
    };
    await expect(
      service.create(admin, {
        ...bank,
        recoveryMode: AdvanceRecoveryMode.MONTHLY_INSTALLMENT,
      }),
    ).rejects.toThrow('recover each month');
    await expect(
      service.create(admin, {
        ...bank,
        recoveryMode: AdvanceRecoveryMode.MONTHLY_INSTALLMENT,
        installmentAmount: 6000,
      }),
    ).rejects.toThrow('cannot be more than');
    await expect(
      service.create(admin, { ...bank, date: '2099-01-01' }),
    ).rejects.toThrow('future');
    await expect(
      service.create(admin, { ...bank, date: '2025-12-31' }),
    ).rejects.toThrow('not employed');

    prisma.payrollRun.findUnique.mockResolvedValue({
      status: PayrollRunStatus.FINALIZED,
    });
    await expect(service.create(admin, bank)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it("404s for another restaurant's employee", async () => {
    prisma.employee.findFirst.mockResolvedValue(null);
    await expect(
      service.create(admin, { ...cashAdvance, employeeId: 'other' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.employee.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'other', restaurantId: 'rest-1' },
      }),
    );
  });

  describe('idempotency', () => {
    const withKey = {
      employeeId: 'emp-1',
      date: '2026-11-20',
      amount: 5000,
      source: AdvanceSource.BANK,
      idempotencyKey: 'key-12345678',
    };
    const existing = {
      id: 'adv-old',
      employeeId: 'emp-1',
      amount: new Prisma.Decimal(5000),
      recoveredAmount: new Prisma.Decimal(0),
      registerId: null,
      date: toDateOnly('2026-11-20'),
      employee,
    };

    it('returns the first advance on a retry instead of paying twice', async () => {
      prisma.employeeAdvance.findUnique.mockResolvedValue(existing);
      const result = await service.create(admin, withKey);
      expect(result.id).toBe('adv-old');
      expect(prisma.expense.create).not.toHaveBeenCalled();
    });

    it('rejects a reused key for a different advance', async () => {
      prisma.employeeAdvance.findUnique.mockResolvedValue({
        ...existing,
        amount: new Prisma.Decimal(9999),
      });
      await expect(service.create(admin, withKey)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('returns the winner when two identical requests race', async () => {
      prisma.employeeAdvance.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existing);
      prisma.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      const result = await service.create(admin, withKey);
      expect(result.id).toBe('adv-old');
    });
  });

  describe('void', () => {
    const advance = {
      id: 'adv-1',
      restaurantId: 'rest-1',
      date: toDateOnly('2026-11-20'),
      recoveredAmount: new Prisma.Decimal(0),
      expenseId: 'exp-1',
    };

    it('deletes the advance and its expense together', async () => {
      prisma.employeeAdvance.findFirst.mockResolvedValue(advance);
      prisma.expense.findFirst.mockResolvedValue({
        id: 'exp-1',
        registerAccount: { closedAt: null },
      });
      await expect(service.void(admin, 'adv-1')).resolves.toEqual({
        id: 'adv-1',
        voided: true,
      });
      expect(prisma.$transaction).toHaveBeenCalledWith([
        { where: { id: 'adv-1' } },
        { where: { id: 'exp-1' } },
      ]);
    });

    it('refuses once anything was recovered', async () => {
      prisma.employeeAdvance.findFirst.mockResolvedValue({
        ...advance,
        recoveredAmount: new Prisma.Decimal(100),
      });
      await expect(service.void(admin, 'adv-1')).rejects.toThrow(
        'already been recovered',
      );
    });

    it('refuses after the register session closed', async () => {
      prisma.employeeAdvance.findFirst.mockResolvedValue(advance);
      prisma.expense.findFirst.mockResolvedValue({
        id: 'exp-1',
        registerAccount: { closedAt: new Date() },
      });
      await expect(service.void(admin, 'adv-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('ExpensesService payroll protection', () => {
  const prisma = {
    expense: {
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };
  let service: ExpensesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        ExpensesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(ExpensesService);
  });

  it('refuses to edit or delete a payroll expense', async () => {
    prisma.expense.findFirst.mockResolvedValue({
      id: 'exp-1',
      source: ExpenseSource.PAYROLL,
      paymentMethod: 'CASH',
      registerId: 'reg-1',
      categoryId: 'cat-adv',
    });
    await expect(service.update(admin, 'exp-1', { amount: 1 })).rejects.toThrow(
      'Staff & Payroll',
    );
    await expect(service.remove(admin, 'exp-1')).rejects.toThrow(
      'Staff & Payroll',
    );
    expect(prisma.expense.update).not.toHaveBeenCalled();
    expect(prisma.expense.delete).not.toHaveBeenCalled();
  });

  it('still deletes manual expenses', async () => {
    prisma.expense.findFirst.mockResolvedValue({
      id: 'exp-2',
      source: ExpenseSource.MANUAL,
    });
    await expect(service.remove(admin, 'exp-2')).resolves.toEqual({
      success: true,
    });
  });
});

describe('AdvancesController', () => {
  it('is restaurant-admin only at class level', () => {
    const roles = new Reflector().get<Role[]>(ROLES_KEY, AdvancesController);
    expect(roles).toEqual([Role.RESTAURANT_ADMIN]);
  });
});
