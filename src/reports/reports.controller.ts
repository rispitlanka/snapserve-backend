import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { CustomerSalesReportQueryDto } from './dto/customer-sales-report-query.dto';
import { InventoryUsageReportQueryDto } from './dto/inventory-usage-report-query.dto';
import { MenuSalesReportQueryDto } from './dto/menu-sales-report-query.dto';
import { ProfitLossReportQueryDto } from './dto/profit-loss-report-query.dto';
import { ExpenseReportQueryDto } from './dto/expense-report-query.dto';
import { PurchaseReportQueryDto } from './dto/purchase-report-query.dto';
import { SalesReportQueryDto } from './dto/sales-report-query.dto';
import { ClosedRegistersReportQueryDto } from './dto/closed-registers-report-query.dto';
import { ReportsService } from './reports.service';

@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @ApiOperation({
    summary: 'Get sales report for a register within a date range',
    description:
      'Returns all completed sale orders made on the given register between startDate and endDate (inclusive), along with summary totals.',
  })
  @Get('sales')
  getSalesReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: SalesReportQueryDto,
  ) {
    return this.reportsService.getSalesReport(actor, query);
  }

  @ApiOperation({
    summary: 'Get sales report for a customer within a date range',
    description:
      'Returns all orders placed by the given customer between startDate and endDate (inclusive), along with summary totals.',
  })
  @Get('customer-sales')
  getCustomerSalesReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: CustomerSalesReportQueryDto,
  ) {
    return this.reportsService.getCustomerSalesReport(actor, query);
  }

  @ApiOperation({
    summary: 'Get menu item sales summary for a category within a date range',
    description:
      'Returns every menu item in the selected category, the quantity sold between startDate and endDate (inclusive), and the individual sales for each item.',
  })
  @Get('menu-sales')
  getMenuSalesReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: MenuSalesReportQueryDto,
  ) {
    return this.reportsService.getMenuSalesReport(actor, query);
  }

  @ApiOperation({
    summary: 'Get daily inventory usage for an item within a date range',
    description:
      'Returns, for each day between startDate and endDate (inclusive), how much of the selected inventory item was consumed by sales (e.g. rice used for biriyani sales that day).',
  })
  @Get('inventory-usage')
  getInventoryUsageReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: InventoryUsageReportQueryDto,
  ) {
    return this.reportsService.getInventoryUsageReport(actor, query);
  }

  @ApiOperation({
    summary: 'Get profit and loss summary for a date range',
    description:
      'Returns Total Sales, Credit Settlement, Purchase Credit Settlement, Total Purchases (cash/register only), Total Expenses, and Net Profit for the given date range (inclusive).',
  })
  @Get('profit-and-loss')
  getProfitAndLossReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: ProfitLossReportQueryDto,
  ) {
    return this.reportsService.getProfitAndLossReport(actor, query);
  }

  @ApiOperation({
    summary: 'Get purchase report for a date range',
    description:
      'Returns purchased inventory items, quantities, rates, and total expenditure for the given date range (inclusive), optionally filtered by an inventory item.',
  })
  @Get('purchase')
  getPurchaseReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: PurchaseReportQueryDto,
  ) {
    return this.reportsService.getPurchaseReport(actor, query);
  }

  @ApiOperation({
    summary: 'Get expense report for a date range',
    description:
      'Returns expenses with category, payee, reference, payment method, and amount for the given date range (inclusive), optionally filtered by category.',
  })
  @Get('expenses')
  getExpenseReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: ExpenseReportQueryDto,
  ) {
    return this.reportsService.getExpenseReport(actor, query);
  }

  @ApiOperation({
    summary: 'Get closed registers account report',
    description:
      'Returns financial summaries for all closed register accounts, optionally filtered by register and date range.',
  })
  @Get('closed-registers')
  getClosedRegistersReport(
    @CurrentUser() actor: AuthUser,
    @Query() query: ClosedRegistersReportQueryDto,
  ) {
    return this.reportsService.getClosedRegistersReport(actor, query);
  }
}
