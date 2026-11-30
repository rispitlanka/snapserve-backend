import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import {
  formatDateOnly,
  monthRange,
  toDateOnly,
  todayDateOnly,
} from '../employees/date-only';
import { isPeriodLocked, periodLockedMessage } from '../payroll/period-lock';
import { PrismaService } from '../prisma/prisma.service';
import {
  allowsWorkDetails,
  daysBetween,
  emptyTotals,
  formatTimeOfDay,
  isEmployedOn,
  timeOnDay,
  type AttendanceTotals,
} from './attendance.rules';
import { BulkAttendanceDto } from './dto/attendance.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far back the day sheet looks for each person's last status. */
const LAST_STATUS_LOOKBACK_DAYS = 31;

const employeeSelect = {
  id: true,
  employeeCode: true,
  fullName: true,
  designation: true,
  payType: true,
  joinDate: true,
  leaveDate: true,
  status: true,
} as const;

type SheetEmployee = Prisma.EmployeeGetPayload<{
  select: typeof employeeSelect;
}>;

type RecordRow = {
  status: AttendanceStatus;
  checkIn: Date | null;
  checkOut: Date | null;
  otHours: Prisma.Decimal;
  note: string | null;
  payrollRunId: string | null;
  updatedAt: Date;
};

type RecordView = {
  status: AttendanceStatus;
  checkIn: string | null;
  checkOut: string | null;
  otHours: number;
  note: string | null;
  locked: boolean;
  updatedAt: Date;
};

const toRecordView = (r: RecordRow): RecordView => ({
  status: r.status,
  checkIn: formatTimeOfDay(r.checkIn),
  checkOut: formatTimeOfDay(r.checkOut),
  otHours: Number(r.otHours.toString()),
  note: r.note,
  locked: r.payrollRunId !== null,
  updatedAt: r.updatedAt,
});

const toEmployeeView = (e: SheetEmployee) => ({
  id: e.id,
  employeeCode: e.employeeCode,
  fullName: e.fullName,
  designation: e.designation,
  payType: e.payType,
  joinDate: formatDateOnly(e.joinDate),
  leaveDate: e.leaveDate ? formatDateOnly(e.leaveDate) : null,
  status: e.status,
});

/** Employed at some point between `from` and `toExclusive`. */
const employedDuring = (
  from: Date,
  toExclusive: Date,
): Prisma.EmployeeWhereInput => ({
  joinDate: { lt: toExclusive },
  OR: [{ leaveDate: null }, { leaveDate: { gte: from } }],
});

@Injectable()
export class AttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private parseDay(value: string): Date {
    try {
      return toDateOnly(value);
    } catch {
      throw new BadRequestException('date must be a valid date (YYYY-MM-DD).');
    }
  }

  /**
   * The daily sheet: everyone employed on that date (joiners after it and
   * leavers before it are left out), with their record or null, and their
   * most recent earlier status so the screen can pre-fill unmarked rows.
   */
  async getDay(actor: AuthUser, date: string) {
    const restaurantId = this.requireRestaurant(actor);
    const day = this.parseDay(date);
    const dayStr = formatDateOnly(day);
    const periodMonth = dayStr.slice(0, 7);

    const employees = await this.prisma.employee.findMany({
      where: {
        restaurantId,
        ...employedDuring(day, new Date(day.getTime() + DAY_MS)),
      },
      select: employeeSelect,
      orderBy: [{ designation: 'asc' }, { fullName: 'asc' }],
    });
    const ids = employees.map((e) => e.id);

    const [records, previous, locked] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { restaurantId, date: day, employeeId: { in: ids } },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          restaurantId,
          employeeId: { in: ids },
          date: {
            lt: day,
            gte: new Date(day.getTime() - LAST_STATUS_LOOKBACK_DAYS * DAY_MS),
          },
        },
        orderBy: { date: 'desc' },
        select: { employeeId: true, status: true },
      }),
      isPeriodLocked(this.prisma, restaurantId, periodMonth),
    ]);

    const byEmployee = new Map(records.map((r) => [r.employeeId, r]));
    const lastStatus = new Map<string, AttendanceStatus>();
    for (const row of previous) {
      if (!lastStatus.has(row.employeeId)) {
        lastStatus.set(row.employeeId, row.status);
      }
    }

    const today = todayDateOnly();
    return {
      date: dayStr,
      isFuture: dayStr > today,
      locked,
      lockedMessage: locked ? periodLockedMessage(periodMonth) : null,
      rows: employees.map((e) => {
        const record = byEmployee.get(e.id);
        return {
          employee: toEmployeeView(e),
          record: record ? toRecordView(record) : null,
          lastStatus: lastStatus.get(e.id) ?? null,
        };
      }),
    };
  }

  /**
   * Saves a whole day in one request: upserts every entry and removes the
   * marks listed in clearEmployeeIds. All or nothing.
   */
  async saveDay(actor: AuthUser, dto: BulkAttendanceDto) {
    const restaurantId = this.requireRestaurant(actor);
    const day = this.parseDay(dto.date);
    const dayStr = formatDateOnly(day);
    const periodMonth = dayStr.slice(0, 7);
    const clearIds = [...new Set(dto.clearEmployeeIds ?? [])];

    if (dayStr > todayDateOnly()) {
      throw new BadRequestException(
        "Attendance can't be marked for a future date.",
      );
    }
    if (dto.records.length === 0 && clearIds.length === 0) {
      throw new BadRequestException('Nothing to save.');
    }

    const recordIds = dto.records.map((r) => r.employeeId);
    if (new Set(recordIds).size !== recordIds.length) {
      throw new BadRequestException('Each employee can appear only once.');
    }
    if (clearIds.some((id) => recordIds.includes(id))) {
      throw new BadRequestException(
        'An employee cannot be both marked and cleared.',
      );
    }

    if (await isPeriodLocked(this.prisma, restaurantId, periodMonth)) {
      throw new ConflictException(periodLockedMessage(periodMonth));
    }

    // Every id must belong to this restaurant and be employed on that day.
    const allIds = [...recordIds, ...clearIds];
    const employees = await this.prisma.employee.findMany({
      where: { restaurantId, id: { in: allIds } },
      select: { id: true, fullName: true, joinDate: true, leaveDate: true },
    });
    const byId = new Map(employees.map((e) => [e.id, e]));
    if (byId.size !== allIds.length) {
      throw new BadRequestException(
        'One or more employees were not found. Reload the sheet and try again.',
      );
    }
    const notEmployed = employees.filter((e) => !isEmployedOn(e, day));
    if (notEmployed.length) {
      throw new BadRequestException(
        `Not employed on ${dayStr}: ${notEmployed.map((e) => e.fullName).join(', ')}.`,
      );
    }

    const data = dto.records.map((entry) => {
      const name = byId.get(entry.employeeId)!.fullName;
      const otHours = entry.otHours ?? 0;
      const worked = allowsWorkDetails(entry.status);
      if (!worked && (entry.checkIn || entry.checkOut || otHours > 0)) {
        throw new BadRequestException(
          `${name}: in/out times and OT can only be recorded on a day they worked.`,
        );
      }
      const checkIn = entry.checkIn ? timeOnDay(day, entry.checkIn) : null;
      const checkOut = entry.checkOut
        ? timeOnDay(day, entry.checkOut, checkIn ?? undefined)
        : null;
      return {
        employeeId: entry.employeeId,
        status: entry.status,
        checkIn,
        checkOut,
        otHours: new Prisma.Decimal(otHours.toFixed(2)),
        note: entry.note ?? null,
      };
    });

    await this.prisma.$transaction([
      ...data.map((row) =>
        this.prisma.attendanceRecord.upsert({
          where: { employeeId_date: { employeeId: row.employeeId, date: day } },
          create: {
            restaurantId,
            date: day,
            markedByUserId: actor.sub,
            ...row,
          },
          update: {
            status: row.status,
            checkIn: row.checkIn,
            checkOut: row.checkOut,
            otHours: row.otHours,
            note: row.note,
            markedByUserId: actor.sub,
          },
        }),
      ),
      ...(clearIds.length
        ? [
            this.prisma.attendanceRecord.deleteMany({
              where: {
                restaurantId,
                date: day,
                employeeId: { in: clearIds },
                payrollRunId: null,
              },
            }),
          ]
        : []),
    ]);

    return this.getDay(actor, dayStr);
  }

  /**
   * Monthly grid: everyone employed at any point in the month, one cell per
   * day, totals per status, OT hours, and the unmarked working days up to
   * today. Payroll (Phase 4) refuses to finalize while unmarked days remain.
   */
  async getMonth(actor: AuthUser, month: string, employeeId?: string) {
    const restaurantId = this.requireRestaurant(actor);
    let range: { from: Date; to: Date };
    try {
      range = monthRange(month);
    } catch {
      throw new BadRequestException('month must look like 2026-12.');
    }
    const { from, to } = range;
    const days = daysBetween(from, to);
    const today = todayDateOnly();

    const employees = await this.prisma.employee.findMany({
      where: {
        restaurantId,
        ...employedDuring(from, to),
        ...(employeeId ? { id: employeeId } : {}),
      },
      select: employeeSelect,
      orderBy: [{ designation: 'asc' }, { fullName: 'asc' }],
    });
    if (employeeId && employees.length === 0) {
      const exists = await this.prisma.employee.count({
        where: { restaurantId, id: employeeId },
      });
      if (!exists) throw new NotFoundException('Employee not found.');
    }

    const [records, locked] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: {
          restaurantId,
          employeeId: { in: employees.map((e) => e.id) },
          date: { gte: from, lt: to },
        },
      }),
      isPeriodLocked(this.prisma, restaurantId, month),
    ]);

    const cellsByEmployee = new Map<string, Map<string, RecordView>>();
    for (const r of records) {
      let cells = cellsByEmployee.get(r.employeeId);
      if (!cells) {
        cells = new Map();
        cellsByEmployee.set(r.employeeId, cells);
      }
      cells.set(formatDateOnly(r.date), toRecordView(r));
    }

    let totalUnmarked = 0;
    const rows = employees.map((e) => {
      const cells = cellsByEmployee.get(e.id) ?? new Map<string, RecordView>();
      const totals: AttendanceTotals = emptyTotals();
      const unmarkedDates: string[] = [];
      let employedDays = 0;

      for (const day of days) {
        const key = formatDateOnly(day);
        const cell = cells.get(key);
        if (cell) {
          totals[cell.status] += 1;
          totals.otHours += cell.otHours;
        }
        if (isEmployedOn(e, day)) {
          employedDays += 1;
          if (!cell && key <= today) unmarkedDates.push(key);
        }
      }
      totals.otHours = Math.round(totals.otHours * 100) / 100;
      totalUnmarked += unmarkedDates.length;

      return {
        employee: toEmployeeView(e),
        cells: Object.fromEntries(cells),
        totals,
        employedDays,
        unmarkedDates,
      };
    });

    return {
      month,
      days: days.map(formatDateOnly),
      today,
      locked,
      lockedMessage: locked ? periodLockedMessage(month) : null,
      totalUnmarked,
      rows,
    };
  }
}
