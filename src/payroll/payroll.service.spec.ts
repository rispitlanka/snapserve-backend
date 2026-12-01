import { BadRequestException, ConflictException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  AdvanceRecoveryMode,
  AdvanceSource,
  AttendanceStatus,
  EmploymentType,
  ExpenseSource,
  PayType,
  PayrollRunStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import type { AuthUser } from '../common/types/auth-user.type';
import { toDateOnly } from '../employees/date-only';
import { PrismaService } from '../prisma/prisma.service';
import { lockRegisterForCashPayment } from '../registers/register-cash';

// The drawer check itself is tested in register-cash.spec.ts.
jest.mock('../registers/register-cash', () => ({
  lockRegisterForCashPayment: jest.fn(),
  expectedRegisterCash: jest.fn(),
}));
const lockRegister = lockRegisterForCashPayment as jest.Mock;
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';

const D = (v: number | string) => new Prisma.Decimal(v);

const firstCallArg = <T>(fn: jest.Mock): T =>
  (fn.mock.calls as unknown[][])[0][0] as T;

const admin: AuthUser = {
  sub: 'admin-1',
  role: Role.RESTAURANT_ADMIN,
  restaurantId: 'rest-1',
  registerId: null,
};

const settings = {
  restaurantId: 'rest-1',
  workingDaysPerMonth: 26,
  hoursPerDay: D(8),
  otMultiplier: D('1.5'),
  otEpfLiable: false,
  epfEmployeeRate: D(8),
  epfEmployerRate: D(12),
  etfRate: D(3),
  advanceCategoryId: 'cat-adv',
  salaryCategoryId: 'cat-sal',
  epfEtfCategoryId: 'cat-epf',
};

const employee = {
  id: 'emp-1',
  employeeCode: 'EMP-0001',
  fullName: 'Kamal Perera',
  designation: 'Chef',
  payType: PayType.MONTHLY,
  basicRate: D(45000),
  epfEnabled: true,
  epfNumber: '123',
  employmentType: EmploymentType.PERMANENT,
  joinDate: toDateOnly('2026-01-01'),
  leaveDate: null,
  bankName: null,
  bankAccountNo: null,
};

/** November 2026, fully marked: present every day except one absence. */
const novemberRecords = (absentDay = 3) =>
  Array.from({ length: 30 }, (_, i) => ({
    employeeId: 'emp-1',
    date: toDateOnly(`2026-11-${String(i + 1).padStart(2, '0')}`),
    status:
      i + 1 === absentDay ? AttendanceStatus.ABSENT : AttendanceStatus.PRESENT,
    checkIn: null,
    checkOut: null,
    otHours: D(0),
  }));

const advance = {
  id: 'adv-1',
  employeeId: 'emp-1',
  date: toDateOnly('2026-11-10'),
  amount: D(10000),
  recoveredAmount: D(0),
  recoveryMode: AdvanceRecoveryMode.FULL_NEXT_PAYROLL,
  installmentAmount: null,
};

const makePrisma = () => {
  const prisma = {
    $transaction: jest.fn(),
    payrollSettings: {
      upsert: jest.fn().mockResolvedValue(settings),
      update: jest.fn(),
    },
    employee: { findMany: jest.fn(), findFirst: jest.fn() },
    attendanceRecord: { findMany: jest.fn(), updateMany: jest.fn() },
    payrollAdjustment: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    employeeAdvance: {
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payrollRun: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn(),
    },
    payslip: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
    },
    expense: { create: jest.fn() },
    expenseCategory: {
      findFirst: jest.fn().mockResolvedValue({ id: 'cat-sal' }),
      count: jest.fn(),
      createMany: jest.fn(),
      create: jest.fn(),
    },
    registerAccount: { findFirst: jest.fn() },
  };
  prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) =>
    fn(prisma),
  );
  prisma.employee.findMany.mockResolvedValue([employee]);
  prisma.attendanceRecord.findMany.mockResolvedValue(novemberRecords());
  prisma.employeeAdvance.findMany.mockResolvedValue([advance]);
  prisma.employeeAdvance.findUniqueOrThrow.mockResolvedValue({
    amount: D(10000),
  });
  return prisma;
};

type Internals = {
  computeRun: (
    restaurantId: string,
    month: string,
    overrides: Map<string, unknown>,
  ) => Promise<unknown[]>;
  toPayslipRow: (
    restaurantId: string,
    runId: string,
    month: string,
    computed: unknown,
  ) => Record<string, unknown>;
};

describe('PayrollService', () => {
  let service: PayrollService;
  let prisma: ReturnType<typeof makePrisma>;
  let getRunSpy: jest.SpyInstance;

  beforeAll(() => {
    // 10 Dec 2026, Sri Lanka morning: November has ended, December hasn't.
    jest.useFakeTimers({
      now: new Date('2026-12-10T04:00:00Z'),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'setTimeout',
        'setInterval',
        'queueMicrotask',
      ],
    });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(async () => {
    lockRegister.mockReset();
    prisma = makePrisma();
    const moduleRef = await Test.createTestingModule({
      providers: [PayrollService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(PayrollService);
    getRunSpy = jest
      .spyOn(service, 'getRun')
      .mockResolvedValue({} as Awaited<ReturnType<PayrollService['getRun']>>);
  });

  /** Payslip rows as a draft would have stored them for current data. */
  const storedDraftRows = async (runId = 'run-1') => {
    const internals = service as unknown as Internals;
    const computed = await internals.computeRun('rest-1', '2026-11', new Map());
    return computed.map((c) => ({
      ...internals.toPayslipRow('rest-1', runId, '2026-11', c),
      note: null,
    }));
  };

  describe('generate', () => {
    it('computes every payslip from attendance and advances and saves the draft', async () => {
      prisma.payrollRun.findUnique.mockResolvedValue(null);
      prisma.payrollRun.create.mockResolvedValue({ id: 'run-1' });
      prisma.payrollRun.findFirst.mockResolvedValue({
        status: PayrollRunStatus.DRAFT,
      });

      await service.generate(admin, '2026-11');

      expect(
        firstCallArg<{ where: { restaurantId: string } }>(
          prisma.employee.findMany,
        ).where.restaurantId,
      ).toBe('rest-1');
      const rows = firstCallArg<{ data: Record<string, unknown>[] }>(
        prisma.payslip.createMany,
      ).data;
      expect(rows).toHaveLength(1);
      const row = rows[0];
      // 1 day absent: 45,000 − 1,730.77; EPF 8% of 43,269.23; 10,000 advance
      expect((row.gross as Prisma.Decimal).toFixed(2)).toBe('43269.23');
      expect((row.epfEmployee as Prisma.Decimal).toFixed(2)).toBe('3461.54');
      expect((row.advanceRecovery as Prisma.Decimal).toFixed(2)).toBe(
        '10000.00',
      );
      expect((row.net as Prisma.Decimal).toFixed(2)).toBe('29807.69');
      expect(row.restaurantId).toBe('rest-1');
      expect(getRunSpy).toHaveBeenCalledWith(admin, 'run-1');
    });

    it('refuses a future month and a finalized month', async () => {
      await expect(service.generate(admin, '2027-01')).rejects.toThrow(
        'future month',
      );
      prisma.payrollRun.findUnique.mockResolvedValue({
        id: 'run-1',
        status: PayrollRunStatus.FINALIZED,
        payslips: [],
      });
      await expect(service.generate(admin, '2026-11')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('refuses when no one was employed', async () => {
      prisma.payrollRun.findUnique.mockResolvedValue(null);
      prisma.employee.findMany.mockResolvedValue([]);
      await expect(service.generate(admin, '2026-11')).rejects.toThrow(
        'No one was employed',
      );
    });
  });

  describe('finalize', () => {
    const draftRun = (payslips: unknown[], periodMonth = '2026-11') => ({
      id: 'run-1',
      restaurantId: 'rest-1',
      periodMonth,
      status: PayrollRunStatus.DRAFT,
      payslips,
    });

    it('refuses before the month has ended', async () => {
      prisma.payrollRun.findFirst.mockResolvedValue(draftRun([], '2026-12'));
      await expect(service.finalize(admin, 'run-1')).rejects.toThrow(
        'hasn’t ended yet',
      );
    });

    it('refuses and refreshes the draft when data changed since it was generated', async () => {
      const stored = await storedDraftRows();
      // Attendance changed afterwards: a second absence.
      prisma.attendanceRecord.findMany.mockResolvedValue(
        novemberRecords().map((r, i) =>
          i === 4 ? { ...r, status: AttendanceStatus.ABSENT } : r,
        ),
      );
      prisma.payrollRun.findFirst
        .mockResolvedValueOnce(draftRun(stored))
        .mockResolvedValueOnce({ status: PayrollRunStatus.DRAFT }); // saveDraft

      await expect(service.finalize(admin, 'run-1')).rejects.toThrow(
        'changed since this draft was generated',
      );
      expect(prisma.payslip.createMany).toHaveBeenCalled(); // draft refreshed
      expect(prisma.payrollRun.updateMany).not.toHaveBeenCalled(); // not locked
    });

    it('refuses while days are unmarked', async () => {
      prisma.attendanceRecord.findMany.mockResolvedValue(
        novemberRecords().slice(0, 29),
      );
      const stored = await storedDraftRows();
      prisma.payrollRun.findFirst.mockResolvedValue(draftRun(stored));
      await expect(service.finalize(admin, 'run-1')).rejects.toThrow(
        'not marked',
      );
      expect(prisma.payrollRun.updateMany).not.toHaveBeenCalled();
    });

    it('locks the month, applies recoveries and stamps attendance and adjustments', async () => {
      const stored = await storedDraftRows();
      prisma.payrollRun.findFirst.mockResolvedValue(draftRun(stored));

      await service.finalize(admin, 'run-1');

      const lock = firstCallArg<{
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }>(prisma.payrollRun.updateMany);
      expect(lock.where).toEqual({
        id: 'run-1',
        status: PayrollRunStatus.DRAFT,
      });
      expect(lock.data.status).toBe(PayrollRunStatus.FINALIZED);
      expect((lock.data.totalNet as Prisma.Decimal).toFixed(2)).toBe(
        '29807.69',
      );

      const recovery = firstCallArg<{
        where: Record<string, unknown>;
        data: { recoveredAmount: Prisma.Decimal; isSettled: boolean };
      }>(prisma.employeeAdvance.updateMany);
      expect(recovery.where).toEqual({
        id: 'adv-1',
        restaurantId: 'rest-1',
        recoveredAmount: { equals: D(0) },
      });
      expect(recovery.data.recoveredAmount.toFixed(2)).toBe('10000.00');
      expect(recovery.data.isSettled).toBe(true);

      expect(prisma.attendanceRecord.updateMany).toHaveBeenCalledWith({
        where: {
          restaurantId: 'rest-1',
          employeeId: { in: ['emp-1'] },
          date: { gte: toDateOnly('2026-11-01'), lt: toDateOnly('2026-12-01') },
        },
        data: { payrollRunId: 'run-1' },
      });
      expect(prisma.payrollAdjustment.updateMany).toHaveBeenCalledWith({
        where: {
          restaurantId: 'rest-1',
          periodMonth: '2026-11',
          payrollRunId: null,
        },
        data: { payrollRunId: 'run-1' },
      });
    });

    it('rolls back if an advance changed underneath', async () => {
      const stored = await storedDraftRows();
      prisma.payrollRun.findFirst.mockResolvedValue(draftRun(stored));
      prisma.employeeAdvance.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.finalize(admin, 'run-1')).rejects.toThrow(
        'advance changed',
      );
    });
  });

  describe('pay', () => {
    const finalizedRun = (payslips: unknown[]) => ({
      id: 'run-1',
      periodMonth: '2026-11',
      status: PayrollRunStatus.FINALIZED,
      payslips,
    });
    const slip = (id: string, net: number, paidAt: Date | null = null) => ({
      id,
      net: D(net),
      paidAt,
      employee: { fullName: `Person ${id}`, employeeCode: `EMP-${id}` },
    });

    it('creates one Salaries expense per unpaid payslip, as cash on the open register', async () => {
      prisma.payrollRun.findFirst.mockResolvedValue(
        finalizedRun([slip('p1', 29807.69), slip('p2', 0)]),
      );
      lockRegister.mockResolvedValue({
        id: 'acct-1',
        registerId: 'reg-1',
        registerName: 'Front counter',
      });
      prisma.expense.create.mockResolvedValue({ id: 'exp-1' });

      await service.pay(admin, 'run-1', {
        payslipIds: ['p1', 'p2'],
        source: AdvanceSource.REGISTER_CASH,
        registerId: 'reg-1',
      });

      // The drawer must cover the whole batch, checked inside the transaction.
      const [, , registerId, amount] = lockRegister.mock.calls[0] as [
        unknown,
        string,
        string,
        Prisma.Decimal,
      ];
      expect(registerId).toBe('reg-1');
      expect(amount.toFixed(2)).toBe('29807.69');

      expect(prisma.expense.create).toHaveBeenCalledTimes(1); // zero net: no expense
      const expense = firstCallArg<{ data: Record<string, unknown> }>(
        prisma.expense.create,
      ).data;
      expect(expense).toMatchObject({
        paymentMethod: 'CASH',
        source: ExpenseSource.PAYROLL,
        registerAccountId: 'acct-1',
        description: 'Salary November 2026 — EMP-p1',
      });
      expect((expense.amount as Prisma.Decimal).toFixed(2)).toBe('29807.69');
      expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(2);
      expect(prisma.payrollRun.update).toHaveBeenCalledWith({
        where: { id: 'run-1' },
        data: { status: PayrollRunStatus.PAID },
      });
    });

    it('refuses cash the drawer cannot cover and pays no one', async () => {
      prisma.payrollRun.findFirst.mockResolvedValue(
        finalizedRun([slip('p1', 29807.69)]),
      );
      lockRegister.mockRejectedValue(
        new BadRequestException(
          'Front counter has only Rs. 3000.00 in the drawer',
        ),
      );
      await expect(
        service.pay(admin, 'run-1', {
          payslipIds: ['p1'],
          source: AdvanceSource.REGISTER_CASH,
          registerId: 'reg-1',
        }),
      ).rejects.toThrow('in the drawer');
      expect(prisma.expense.create).not.toHaveBeenCalled();
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('skips payslips already paid, so a retry never pays twice', async () => {
      prisma.payrollRun.findFirst.mockResolvedValue(
        finalizedRun([slip('p1', 100, new Date())]),
      );
      await service.pay(admin, 'run-1', {
        payslipIds: ['p1'],
        source: AdvanceSource.BANK,
      });
      expect(prisma.expense.create).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rolls back the batch if a payslip was paid concurrently', async () => {
      prisma.payrollRun.findFirst.mockResolvedValue(
        finalizedRun([slip('p1', 100)]),
      );
      prisma.expense.create.mockResolvedValue({ id: 'exp-1' });
      prisma.payslip.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.pay(admin, 'run-1', {
          payslipIds: ['p1'],
          source: AdvanceSource.BANK,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses to pay a draft or payslips from another run', async () => {
      prisma.payrollRun.findFirst.mockResolvedValue({
        ...finalizedRun([]),
        status: PayrollRunStatus.DRAFT,
      });
      await expect(
        service.pay(admin, 'run-1', {
          payslipIds: ['x'],
          source: AdvanceSource.BANK,
        }),
      ).rejects.toThrow('Finalize');
      prisma.payrollRun.findFirst.mockResolvedValue(finalizedRun([]));
      await expect(
        service.pay(admin, 'run-1', {
          payslipIds: ['x'],
          source: AdvanceSource.BANK,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('records EPF/ETF as one expense: employee 8% + employer 12% + ETF 3%', async () => {
    prisma.payrollRun.findFirst.mockResolvedValue({
      id: 'run-1',
      periodMonth: '2026-11',
      status: PayrollRunStatus.PAID,
      epfEtfPaidAt: null,
      totalEmployerEpf: D('4984.62'),
      totalEtf: D('1246.15'),
      payslips: [{ epfEmployee: D('3323.08') }],
    });
    prisma.expense.create.mockResolvedValue({ id: 'exp-epf' });
    prisma.expenseCategory.findFirst.mockResolvedValue({ id: 'cat-epf' });

    await service.epfEtfPaid(admin, 'run-1', { source: AdvanceSource.BANK });

    const expense = firstCallArg<{ data: Record<string, unknown> }>(
      prisma.expense.create,
    ).data;
    expect((expense.amount as Prisma.Decimal).toFixed(2)).toBe('9553.85');
    expect(expense.paymentMethod).toBe('BANK_TRANSFER');
    const marked = firstCallArg<{
      where: unknown;
      data: { epfEtfPaidAt: Date; epfEtfExpenseId: string };
    }>(prisma.payrollRun.updateMany);
    expect(marked.where).toEqual({ id: 'run-1', epfEtfPaidAt: null });
    expect(marked.data.epfEtfPaidAt).toBeInstanceOf(Date);
    expect(marked.data.epfEtfExpenseId).toBe('exp-epf');
  });

  describe('adjustments', () => {
    it('refuses a finalized month', async () => {
      prisma.employee.findFirst.mockResolvedValue(employee);
      prisma.payrollRun.findUnique.mockResolvedValue({
        status: PayrollRunStatus.FINALIZED,
      });
      await expect(
        service.createAdjustment(admin, {
          employeeId: 'emp-1',
          periodMonth: '2026-11',
          kind: 'ADDITION',
          label: 'Bonus',
          amount: 1000,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses someone not employed that month', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        ...employee,
        joinDate: toDateOnly('2026-12-05'),
      });
      await expect(
        service.createAdjustment(admin, {
          employeeId: 'emp-1',
          periodMonth: '2026-11',
          kind: 'DEDUCTION',
          label: 'Fine',
          amount: 500,
        }),
      ).rejects.toThrow('not employed');
    });
  });
});

describe('PayrollController', () => {
  it('is restaurant-admin only at class level', () => {
    const roles = new Reflector().get<Role[]>(ROLES_KEY, PayrollController);
    expect(roles).toEqual([Role.RESTAURANT_ADMIN]);
  });
});
