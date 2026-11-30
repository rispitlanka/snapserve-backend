import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  EmployeeStatus,
  EmploymentType,
  PayType,
  Prisma,
  Role,
} from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { toDateOnly, todayDateOnly } from './date-only';
import { EmployeesController } from './employees.controller';
import { EmployeesService, formatEmployeeCode } from './employees.service';

/** First argument of a mock's first call, typed (keeps lint's no-unsafe-* rules happy). */
const firstCallArg = <T>(fn: jest.Mock): T =>
  (fn.mock.calls as unknown[][])[0][0] as T;

const admin: AuthUser = {
  sub: 'admin-1',
  role: Role.RESTAURANT_ADMIN,
  restaurantId: 'rest-1',
  registerId: null,
};

const baseEmployee = {
  id: 'emp-1',
  restaurantId: 'rest-1',
  employeeCode: 'EMP-0001',
  fullName: 'Kamal Perera',
  designation: 'Chef',
  employmentType: EmploymentType.PERMANENT,
  joinDate: toDateOnly('2026-01-15'),
  leaveDate: null,
  status: EmployeeStatus.ACTIVE,
  payType: PayType.MONTHLY,
  basicRate: new Prisma.Decimal('45000.00'),
  epfEnabled: false,
  epfNumber: null,
  notes: null,
};

describe('EmployeesService', () => {
  let service: EmployeesService;

  const tx = {
    payrollSettings: { upsert: jest.fn() },
    employee: { create: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    employeeAdvance: { groupBy: jest.fn(), findMany: jest.fn() },
    attendanceRecord: { groupBy: jest.fn() },
    payslip: { findMany: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.employeeAdvance.groupBy.mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        EmployeesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(EmployeesService);
  });

  it('formats employee codes', () => {
    expect(formatEmployeeCode(7)).toBe('EMP-0007');
    expect(formatEmployeeCode(12345)).toBe('EMP-12345');
  });

  describe('create', () => {
    it('takes the next code from the per-restaurant counter and stores dates as DATE', async () => {
      tx.payrollSettings.upsert.mockResolvedValue({ employeeSequence: 8 });
      tx.employee.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => ({
          id: 'emp-new',
          ...data,
        }),
      );

      const result = await service.create(admin, {
        fullName: 'Nimal Silva',
        designation: 'Waiter',
        joinDate: '2026-12-01',
        payType: PayType.DAILY,
        basicRate: 1800,
      });

      expect(tx.payrollSettings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { restaurantId: 'rest-1' },
          update: { employeeSequence: { increment: 1 } },
        }),
      );
      const { data } = firstCallArg<{
        data: {
          employeeCode: string;
          restaurantId: string;
          createdByUserId: string;
          joinDate: Date;
          basicRate: Prisma.Decimal;
        };
      }>(tx.employee.create);
      expect(data.employeeCode).toBe('EMP-0008');
      expect(data.restaurantId).toBe('rest-1');
      expect(data.createdByUserId).toBe('admin-1');
      expect(data.joinDate.toISOString()).toBe('2026-12-01T00:00:00.000Z');
      expect(data.basicRate.toFixed(2)).toBe('1800.00');
      expect(result.warnings).toEqual([]);
    });

    it('warns (without blocking) when a monthly basic is below minimum wage', async () => {
      tx.payrollSettings.upsert.mockResolvedValue({ employeeSequence: 1 });
      tx.employee.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => ({ ...data }),
      );

      const result = await service.create(admin, {
        fullName: 'A',
        designation: 'Cleaner',
        joinDate: '2026-12-01',
        payType: PayType.MONTHLY,
        basicRate: 25000,
      });
      expect(result.warnings[0]).toMatch(/minimum wage/);
    });

    it('rejects impossible dates', async () => {
      await expect(
        service.create(admin, {
          fullName: 'A',
          designation: 'Cook',
          joinDate: '2026-02-30',
          payType: PayType.MONTHLY,
          basicRate: 40000,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('restaurant scoping', () => {
    it("returns 404 for another restaurant's employee", async () => {
      prisma.employee.findFirst.mockResolvedValue(null);
      await expect(service.getById(admin, 'emp-other')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { id: 'emp-other', restaurantId: 'rest-1' },
      });
    });

    it('rejects users without a restaurant', async () => {
      await expect(
        service.list({ ...admin, restaurantId: null }, {}),
      ).rejects.toThrow('Restaurant context is required.');
    });

    it('scopes list queries and adds advance balances', async () => {
      prisma.employee.findMany.mockResolvedValue([baseEmployee]);
      prisma.employeeAdvance.groupBy.mockResolvedValue([
        {
          employeeId: 'emp-1',
          _sum: {
            amount: new Prisma.Decimal(10000),
            recoveredAmount: new Prisma.Decimal(2500),
          },
        },
      ]);
      const rows = await service.list(admin, { q: 'kamal' });
      expect(
        firstCallArg<{ where: { restaurantId: string } }>(
          prisma.employee.findMany,
        ).where.restaurantId,
      ).toBe('rest-1');
      expect(rows[0].advanceBalance.toFixed(2)).toBe('7500.00');
    });
  });

  describe('resign', () => {
    it('sets status and leave date and returns the outstanding advance', async () => {
      prisma.employee.findFirst.mockResolvedValue(baseEmployee);
      prisma.employee.update.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => ({
          ...baseEmployee,
          ...data,
        }),
      );
      prisma.employeeAdvance.groupBy.mockResolvedValue([
        {
          employeeId: 'emp-1',
          _sum: {
            amount: new Prisma.Decimal(5000),
            recoveredAmount: new Prisma.Decimal(0),
          },
        },
      ]);

      const result = await service.resign(admin, 'emp-1', {
        leaveDate: '2026-12-31',
        reason: 'Moved abroad',
      });
      expect(result.status).toBe(EmployeeStatus.RESIGNED);
      expect(result.leaveDate?.toISOString().slice(0, 10)).toBe('2026-12-31');
      expect(result.notes).toBe('2026-12-31: Resigned — Moved abroad');
      expect(result.outstandingAdvance.toFixed(2)).toBe('5000.00');
    });

    it('refuses a leave date before the join date', async () => {
      prisma.employee.findFirst.mockResolvedValue(baseEmployee);
      await expect(
        service.resign(admin, 'emp-1', { leaveDate: '2025-12-31' }),
      ).rejects.toThrow('before the join date');
    });

    it('refuses to resign someone who already left', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        ...baseEmployee,
        status: EmployeeStatus.RESIGNED,
      });
      await expect(
        service.resign(admin, 'emp-1', { leaveDate: '2026-12-31' }),
      ).rejects.toThrow('already left');
    });
  });

  it('summary counts this month’s attendance and open advances', async () => {
    prisma.employee.findFirst.mockResolvedValue(baseEmployee);
    prisma.attendanceRecord.groupBy.mockResolvedValue([
      {
        status: 'PRESENT',
        _count: { _all: 20 },
        _sum: { otHours: new Prisma.Decimal(6) },
      },
      {
        status: 'ABSENT',
        _count: { _all: 2 },
        _sum: { otHours: new Prisma.Decimal(0) },
      },
    ]);
    prisma.employeeAdvance.findMany.mockResolvedValue([
      {
        id: 'a1',
        amount: new Prisma.Decimal(10000),
        recoveredAmount: new Prisma.Decimal(4000),
      },
    ]);
    prisma.payslip.findMany.mockResolvedValue([]);

    const result = await service.summary(admin, 'emp-1');
    expect(result.attendance.periodMonth).toBe(todayDateOnly().slice(0, 7));
    expect(result.attendance.totals.PRESENT).toBe(20);
    expect(result.attendance.totals.HALF_DAY).toBe(0);
    expect(result.attendance.otHours.toString()).toBe('6');
    expect(result.advanceBalance.toFixed(2)).toBe('6000.00');
  });
});

describe('EmployeesController', () => {
  it('is restaurant-admin only at class level', () => {
    const roles = new Reflector().get<Role[]>(ROLES_KEY, EmployeesController);
    expect(roles).toEqual([Role.RESTAURANT_ADMIN]);
  });
});
