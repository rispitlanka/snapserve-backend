import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { AttendanceService } from './attendance.service';
import {
  AttendanceDayQueryDto,
  AttendanceMonthQueryDto,
  BulkAttendanceDto,
} from './dto/attendance.dto';

/** Daily attendance for employees. Restaurant admin only. */
@ApiTags('Attendance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  @ApiOperation({
    summary:
      'Day sheet: everyone employed on the date, with their record (or null) and last status',
  })
  @Get()
  getDay(
    @CurrentUser() actor: AuthUser,
    @Query() query: AttendanceDayQueryDto,
  ) {
    return this.attendanceService.getDay(actor, query.date);
  }

  @ApiOperation({
    summary:
      'Save a whole day: upsert entries and clear marks. Refused for future dates and finalized months.',
  })
  @Put('bulk')
  saveDay(@CurrentUser() actor: AuthUser, @Body() dto: BulkAttendanceDto) {
    return this.attendanceService.saveDay(actor, dto);
  }

  @ApiOperation({
    summary: 'Monthly grid with per-employee totals and unmarked days',
  })
  @Get('month')
  getMonth(
    @CurrentUser() actor: AuthUser,
    @Query() query: AttendanceMonthQueryDto,
  ) {
    return this.attendanceService.getMonth(
      actor,
      query.month,
      query.employeeId,
    );
  }
}
