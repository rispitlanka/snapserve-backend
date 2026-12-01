import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import {
  EmployeeStatementQueryDto,
  MonthQueryDto,
  MonthRangeQueryDto,
} from './dto/payroll-reports.dto';
import { PayrollReportsService } from './payroll-reports.service';

/** Staff & payroll reports, under /reports like the other reports. */
@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('reports')
export class PayrollReportsController {
  constructor(private readonly reports: PayrollReportsService) {}

  @ApiOperation({
    summary:
      'One employee over a date range: attendance, leave, advances, recoveries, adjustments, salary, advance balance',
  })
  @Get('employee-statement')
  employeeStatement(
    @CurrentUser() actor: AuthUser,
    @Query() query: EmployeeStatementQueryDto,
  ) {
    return this.reports.employeeStatement(
      actor,
      query.employeeId,
      query.from,
      query.to,
    );
  }

  @ApiOperation({ summary: 'Finalized payroll by month, with totals' })
  @Get('payroll-summary')
  payrollSummary(
    @CurrentUser() actor: AuthUser,
    @Query() query: MonthRangeQueryDto,
  ) {
    return this.reports.payrollSummary(actor, query.from, query.to);
  }

  @ApiOperation({ summary: 'Employees who still owe on advances' })
  @Get('advances-outstanding')
  advancesOutstanding(@CurrentUser() actor: AuthUser) {
    return this.reports.advancesOutstanding(actor);
  }

  @ApiOperation({ summary: 'EPF/ETF contributions per employee for a month' })
  @Get('epf-etf')
  epfEtf(@CurrentUser() actor: AuthUser, @Query() query: MonthQueryDto) {
    return this.reports.epfEtf(actor, query.month);
  }
}
