import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { DashboardService } from './dashboard.service';
import { DashboardSummaryQueryDto } from './dto/dashboard-summary-query.dto';

@ApiTags('Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @ApiOperation({
    summary: 'Get restaurant admin dashboard summary for a date range',
    description:
      'Returns Total Sales, Total Expenses, Total Purchases, Total Credit Future Settlement (outstanding customer credit), Net Profit, and Monthly Sales Summary (cash + card + bank + credit per calendar month within the date range) for the given date range (inclusive).',
  })
  @Get('summary')
  getSummary(
    @CurrentUser() actor: AuthUser,
    @Query() query: DashboardSummaryQueryDto,
  ) {
    return this.dashboardService.getSummary(actor, query);
  }

  @ApiOperation({
    summary: 'Get restaurant-wide payment summary for a date range',
    description:
      'Returns net payment received, refunds, voided amounts, and a payment-method breakdown (cash/card/bank) plus credit sales for the given date range (inclusive), across all registers.',
  })
  @Get('payment-summary')
  getPaymentSummary(
    @CurrentUser() actor: AuthUser,
    @Query() query: DashboardSummaryQueryDto,
  ) {
    return this.dashboardService.getPaymentSummary(actor, query);
  }
}
