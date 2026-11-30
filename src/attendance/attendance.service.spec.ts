import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  AttendanceStatus,
  PayrollRunStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import type { AuthUser } from '../common/types/auth-user.type';
import { toDateOnly } from '../employees/date-only';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceController } from './attendance.controller';
import {
  allowsWorkDetails,
  daysBetween,
  formatTimeOfDay,
  isEmployedOn,
  timeOnDay,
} from './attendance.rules';
import { AttendanceService } from './attendance.service';

/** First argument of a mock's first call, typed (keeps lint's no-unsafe-* rules happy). */
const firstCallArg = <T>(fn: jest.Mock): T =>
  (fn.mock.calls as unknown[][])[0][0] as T;

const admin: AuthUser = {
  sub: 'admin-1',
  role: Role.RESTAURANT_ADMIN,
  restaurantId: 'rest-1',
  registerId: null,
};

const d = toDateOnly;

describe('attendance rules', () => {
  it('treats join and leave dates as inclusive', () => {
    const e = { joinDate: d('2026-11-10'), leaveDate: d('2026-11-20') };
    expect(isEmployedOn(e, d('2026-11-09'))).toBe(false);
    expect(isEmployedOn(e, d('2026-11-10'))).toBe(true);
    expect(isEmployedOn(e, d('2026-11-20'))).toBe(true);
    expect(isEmployedOn(e, d('2026-11-21'))).toBe(false);
    expect(isEmployedOn({ ...e, leaveDate: null }, d('2030-01-01'))).toBe(true);
  });

  it('lists every day of a month', () => {
    const days = daysBetween(d('2026-02-01'), d('2026-03-01'));
    expect(days).toHaveLength(28);
    expect(days[27].toISOString().slice(0, 10)).toBe('2026-02-28');
  });

  it('converts Sri Lanka clock times and handles shifts past midnight', () => {
    const day = d('2026-12-01');
    const checkIn = timeOnDay(day, '18:00');
    expect(checkIn.toISOString()).toBe('2026-12-01T12:30:00.000Z');
    const checkOut = timeOnDay(day, '02:00', checkIn);
    expect(checkOut.toISOString()).toBe('2026-12-01T20:30:00.000Z');
    expect(formatTimeOfDay(checkOut)).toBe('02:00');
    expect(() => timeOnDay(day, '25:00')).toThrow();
  });

  it('only allows times and OT on worked days', () => {
    expect(allowsWorkDetails(AttendanceStatus.PRESENT)).toBe(true);
    expect(allowsWorkDetails(AttendanceStatus.HOLIDAY)).toBe(true);
    expect(allowsWorkDetails(AttendanceStatus.ABSENT)).toBe(false);
    expect(allowsWorkDetails(AttendanceStatus.PAID_LEAVE)).toBe(false);
  });
});

describe('AttendanceService', () => {
  let service: AttendanceService;

  const prisma = {
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
    employee: { findMany: jest.fn(), count: jest.fn() },
    attendanceRecord: {
      findMany: jest.fn(),
      upsert: jest.fn((args: unknown) => args),
      deleteMany: jest.fn((args: unknown) => args),
    },
    payrollRun: { findUnique: jest.fn() },
  };

  const kamal = {
    id: 'emp-1',
    employeeCode: 'EMP-0001',
    fullName: 'Kamal',
    designation: 'Chef',
    payType: 'MONTHLY',
    joinDate: d('2026-01-01'),
    leaveDate: null,
    status: 'ACTIVE',
  };
  const nimal = {
    ...kamal,
    id: 'emp-2',
    employeeCode: 'EMP-0002',
    fullName: 'Nimal',
    joinDate: d('2026-11-15'),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.payrollRun.findUnique.mockResolvedValue(null);
    prisma.attendanceRecord.findMany.mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AttendanceService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(AttendanceService);
  });

  describe('saveDay', () => {
    const save = (overrides: Record<string, unknown> = {}) =>
      service.saveDay(admin, {
        date: '2026-11-20',
        records: [{ employeeId: 'emp-1', status: AttendanceStatus.PRESENT }],
        ...overrides,
      });

    it('refuses future dates', async () => {
      await expect(save({ date: '2099-01-01' })).rejects.toThrow('future date');
    });

    it('refuses a month whose payroll is finalized', async () => {
      prisma.payrollRun.findUnique.mockResolvedValue({
        status: PayrollRunStatus.FINALIZED,
      });
      await expect(save()).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.payrollRun.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            restaurantId_periodMonth: {
              restaurantId: 'rest-1',
              periodMonth: '2026-11',
            },
          },
        }),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('allows saving while the run is still a draft', async () => {
      prisma.payrollRun.findUnique.mockResolvedValue({
        status: PayrollRunStatus.DRAFT,
      });
      prisma.employee.findMany.mockResolvedValue([kamal]);
      await save();
      expect(prisma.$transaction).toHaveBeenCalled();
    });

    it("rejects another restaurant's employee", async () => {
      prisma.employee.findMany.mockResolvedValueOnce([]);
      await expect(save()).rejects.toThrow('not found');
      expect(
        firstCallArg<{ where: { restaurantId: string } }>(
          prisma.employee.findMany,
        ).where.restaurantId,
      ).toBe('rest-1');
    });

    it('rejects someone who had not joined yet', async () => {
      prisma.employee.findMany.mockResolvedValueOnce([nimal]);
      await expect(
        save({
          records: [{ employeeId: 'emp-2', status: AttendanceStatus.PRESENT }],
          date: '2026-11-10',
        }),
      ).rejects.toThrow('Not employed on 2026-11-10: Nimal');
    });

    it('rejects OT on an absent day', async () => {
      prisma.employee.findMany.mockResolvedValueOnce([kamal]);
      await expect(
        save({
          records: [
            {
              employeeId: 'emp-1',
              status: AttendanceStatus.ABSENT,
              otHours: 2,
            },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects duplicates and mark+clear of the same person', async () => {
      await expect(
        save({
          records: [
            { employeeId: 'emp-1', status: AttendanceStatus.PRESENT },
            { employeeId: 'emp-1', status: AttendanceStatus.ABSENT },
          ],
        }),
      ).rejects.toThrow('only once');
      await expect(save({ clearEmployeeIds: ['emp-1'] })).rejects.toThrow(
        'both marked and cleared',
      );
    });

    it('upserts each record and clears unlocked marks in one transaction', async () => {
      prisma.employee.findMany.mockResolvedValueOnce([kamal, nimal]);
      prisma.employee.findMany.mockResolvedValue([]); // getDay after save

      await service.saveDay(admin, {
        date: '2026-11-20',
        records: [
          {
            employeeId: 'emp-1',
            status: AttendanceStatus.PRESENT,
            checkIn: '08:00',
            checkOut: '17:30',
            otHours: 1.5,
            note: 'Covered dinner',
          },
        ],
        clearEmployeeIds: ['emp-2'],
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const upsert = prisma.attendanceRecord.upsert.mock.calls[0][0] as {
        where: unknown;
        create: Record<string, unknown>;
      };
      expect(upsert.where).toEqual({
        employeeId_date: { employeeId: 'emp-1', date: d('2026-11-20') },
      });
      expect(upsert.create).toMatchObject({
        restaurantId: 'rest-1',
        markedByUserId: 'admin-1',
        status: AttendanceStatus.PRESENT,
        note: 'Covered dinner',
      });
      expect((upsert.create.checkIn as Date).toISOString()).toBe(
        '2026-11-20T02:30:00.000Z',
      );
      expect((upsert.create.otHours as Prisma.Decimal).toFixed(2)).toBe('1.50');
      expect(prisma.attendanceRecord.deleteMany).toHaveBeenCalledWith({
        where: {
          restaurantId: 'rest-1',
          date: d('2026-11-20'),
          employeeId: { in: ['emp-2'] },
          payrollRunId: null,
        },
      });
    });
  });

  describe('getDay', () => {
    it('returns records, last status from the most recent earlier day, and lock state', async () => {
      prisma.employee.findMany.mockResolvedValue([kamal, nimal]);
      prisma.attendanceRecord.findMany
        .mockResolvedValueOnce([
          {
            employeeId: 'emp-1',
            status: AttendanceStatus.HALF_DAY,
            checkIn: null,
            checkOut: null,
            otHours: new Prisma.Decimal(0),
            note: null,
            payrollRunId: null,
            updatedAt: new Date(),
          },
        ])
        .mockResolvedValueOnce([
          { employeeId: 'emp-2', status: AttendanceStatus.DAY_OFF },
          { employeeId: 'emp-2', status: AttendanceStatus.PRESENT },
        ]);

      const sheet = await service.getDay(admin, '2026-11-20');
      expect(sheet.rows[0].record?.status).toBe(AttendanceStatus.HALF_DAY);
      expect(sheet.rows[1].record).toBeNull();
      expect(sheet.rows[1].lastStatus).toBe(AttendanceStatus.DAY_OFF);
      expect(sheet.locked).toBe(false);
      expect(sheet.isFuture).toBe(false);
    });
  });

  describe('getMonth', () => {
    it('totals each status and lists unmarked days within employment', async () => {
      prisma.employee.findMany.mockResolvedValue([nimal]); // joined 2026-11-15
      prisma.attendanceRecord.findMany.mockResolvedValue([
        {
          employeeId: 'emp-2',
          date: d('2026-11-15'),
          status: AttendanceStatus.PRESENT,
          checkIn: null,
          checkOut: null,
          otHours: new Prisma.Decimal('2.5'),
          note: null,
          payrollRunId: null,
          updatedAt: new Date(),
        },
        {
          employeeId: 'emp-2',
          date: d('2026-11-16'),
          status: AttendanceStatus.ABSENT,
          checkIn: null,
          checkOut: null,
          otHours: new Prisma.Decimal(0),
          note: 'Sick',
          payrollRunId: null,
          updatedAt: new Date(),
        },
      ]);

      const grid = await service.getMonth(admin, '2026-11');
      expect(grid.days).toHaveLength(30);
      const row = grid.rows[0];
      expect(row.employedDays).toBe(16); // 15th–30th
      expect(row.totals.PRESENT).toBe(1);
      expect(row.totals.ABSENT).toBe(1);
      expect(row.totals.otHours).toBe(2.5);
      expect(row.unmarkedDates).toHaveLength(14);
      expect(row.unmarkedDates[0]).toBe('2026-11-17');
      expect(grid.totalUnmarked).toBe(14);
    });

    it('404s for an employee id from another restaurant', async () => {
      prisma.employee.findMany.mockResolvedValue([]);
      prisma.employee.count.mockResolvedValue(0);
      await expect(
        service.getMonth(admin, '2026-11', 'emp-other'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects a malformed month', async () => {
      await expect(service.getMonth(admin, '2026-13')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });
});

describe('AttendanceController', () => {
  it('is restaurant-admin only at class level', () => {
    const roles = new Reflector().get<Role[]>(ROLES_KEY, AttendanceController);
    expect(roles).toEqual([Role.RESTAURANT_ADMIN]);
  });
});
