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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { PettyCashService } from './petty-cash.service';
import { SetOpeningBalanceDto } from './dto/set-opening-balance.dto';
import { CreatePettyCashEntryDto } from './dto/create-entry.dto';
import { UpdatePettyCashEntryDto } from './dto/update-entry.dto';

@ApiTags('Petty Cash')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN, Role.CASHIER)
@Controller('petty-cash')
export class PettyCashController {
  constructor(private readonly pettyCashService: PettyCashService) {}

  @ApiOperation({
    summary: 'Set opening petty cash balance for a register (one-time)',
    description:
      'Can only be called once per register. Opening balance is locked after first set and carries forward across all sessions.',
  })
  @Post('opening-balance')
  setOpeningBalance(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SetOpeningBalanceDto,
  ) {
    return this.pettyCashService.setOpeningBalance(actor, dto);
  }

  @ApiOperation({
    summary: 'Get petty cash summary for a register',
    description:
      'Returns whether opening balance exists, the opening amount, and the running balance across all sessions.',
  })
  @Get('registers/:registerId/summary')
  getSummary(
    @CurrentUser() actor: AuthUser,
    @Param('registerId') registerId: string,
  ) {
    return this.pettyCashService.getSummary(actor, registerId);
  }

  @ApiOperation({
    summary: 'Create petty cash entry (expense or reimbursement)',
  })
  @Post('entries')
  createEntry(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreatePettyCashEntryDto,
  ) {
    return this.pettyCashService.createEntry(actor, dto);
  }

  @ApiOperation({
    summary: 'List petty cash entries for a register',
    description:
      'By default returns entries for the current cashier session; admins can request all entries.',
  })
  @ApiQuery({
    name: 'scope',
    required: false,
    description: 'Scope of entries: current (default) or all',
    enum: ['current', 'all'],
  })
  @Get('registers/:registerId/entries')
  listEntries(
    @CurrentUser() actor: AuthUser,
    @Param('registerId') registerId: string,
    @Query('scope') scope?: 'current' | 'all',
  ) {
    return this.pettyCashService.listEntries(
      actor,
      registerId,
      scope ?? 'current',
    );
  }

  @ApiOperation({ summary: 'Update a petty cash entry' })
  @Patch('entries/:id')
  updateEntry(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePettyCashEntryDto,
  ) {
    return this.pettyCashService.updateEntry(actor, id, dto);
  }

  @ApiOperation({ summary: 'Delete a petty cash entry' })
  @Delete('entries/:id')
  deleteEntry(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.pettyCashService.deleteEntry(actor, id);
  }
}
