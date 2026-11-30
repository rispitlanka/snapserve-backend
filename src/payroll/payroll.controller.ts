import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import {
  CreateAdjustmentDto,
  CreateRunDto,
  EpfEtfPaidDto,
  ListAdjustmentsQueryDto,
  PayPayslipsDto,
  UpdatePayrollSettingsDto,
  UpdatePayslipDto,
} from './dto/payroll.dto';
import { PayrollService } from './payroll.service';

/** Monthly payroll: Draft → Finalized → Paid. Restaurant admin only. */
@ApiTags('Payroll')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  @ApiOperation({ summary: 'Payroll rules (working days, OT, EPF/ETF rates)' })
  @Get('settings')
  getSettings(@CurrentUser() actor: AuthUser) {
    return this.payrollService.getSettings(actor);
  }

  @ApiOperation({
    summary: 'Update payroll rules; drafts pick them up on regenerate',
  })
  @Patch('settings')
  updateSettings(
    @CurrentUser() actor: AuthUser,
    @Body() dto: UpdatePayrollSettingsDto,
  ) {
    return this.payrollService.updateSettings(actor, dto);
  }

  @ApiOperation({ summary: 'One-off additions and deductions for a month' })
  @Get('adjustments')
  listAdjustments(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListAdjustmentsQueryDto,
  ) {
    return this.payrollService.listAdjustments(
      actor,
      query.month,
      query.employeeId,
    );
  }

  @ApiOperation({ summary: 'Add a bonus, fine or other one-off for a month' })
  @Post('adjustments')
  createAdjustment(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateAdjustmentDto,
  ) {
    return this.payrollService.createAdjustment(actor, dto);
  }

  @ApiOperation({
    summary: 'Remove an adjustment (not once its month is finalized)',
  })
  @Delete('adjustments/:id')
  deleteAdjustment(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.payrollService.deleteAdjustment(actor, id);
  }

  @ApiOperation({ summary: 'All payroll runs, newest month first' })
  @Get('runs')
  listRuns(@CurrentUser() actor: AuthUser) {
    return this.payrollService.listRuns(actor);
  }

  @ApiOperation({ summary: 'Create or regenerate the DRAFT run for a month' })
  @Post('runs')
  generate(@CurrentUser() actor: AuthUser, @Body() dto: CreateRunDto) {
    return this.payrollService.generate(actor, dto.month);
  }

  @ApiOperation({
    summary:
      'Run with payslips, blockers, and whether the draft is out of date',
  })
  @Get('runs/:id')
  getRun(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.payrollService.getRun(actor, id);
  }

  @ApiOperation({ summary: 'Delete a DRAFT run' })
  @Delete('runs/:id')
  deleteDraft(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.payrollService.deleteDraft(actor, id);
  }

  @ApiOperation({
    summary: 'Override advance recovery or add a note (Draft only)',
  })
  @Patch('runs/:id/payslips/:payslipId')
  updatePayslip(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Param('payslipId') payslipId: string,
    @Body() dto: UpdatePayslipDto,
  ) {
    return this.payrollService.updatePayslip(actor, id, payslipId, dto);
  }

  @ApiOperation({
    summary:
      'Recheck, freeze payslips, lock the month and update advance balances',
  })
  @Post('runs/:id/finalize')
  finalize(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.payrollService.finalize(actor, id);
  }

  @ApiOperation({
    summary:
      'Mark payslips paid; one Salaries expense per payslip for the net. Already-paid payslips are skipped.',
  })
  @Post('runs/:id/pay')
  pay(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: PayPayslipsDto,
  ) {
    return this.payrollService.pay(actor, id, dto);
  }

  @ApiOperation({
    summary: 'Record the month’s EPF/ETF payment as one expense',
  })
  @Post('runs/:id/epf-etf-paid')
  epfEtfPaid(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: EpfEtfPaidDto,
  ) {
    return this.payrollService.epfEtfPaid(actor, id, dto);
  }

  @ApiOperation({ summary: 'Payslip data for the print template' })
  @Get('payslips/:id')
  getPayslip(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.payrollService.getPayslip(actor, id);
  }
}
