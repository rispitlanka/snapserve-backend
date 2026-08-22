import {
  Body,
  Controller,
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
import { CreateRegisterDto } from './dto/create-register.dto';
import { UpdateRegisterDto } from './dto/update-register.dto';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto';
import { CloseAccountDto } from './dto/close-account.dto';
import { RegistersService } from './registers.service';

@ApiTags('Registers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('registers')
export class RegistersController {
  constructor(private readonly registersService: RegistersService) {}

  @ApiOperation({ summary: 'Create register (restaurant admin)' })
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateRegisterDto) {
    return this.registersService.create(actor, dto);
  }

  @ApiOperation({ summary: 'List registers with occupancy status' })
  @Get()
  @Roles(Role.RESTAURANT_ADMIN, Role.CASHIER, Role.WAITER)
  list(@CurrentUser() actor: AuthUser) {
    return this.registersService.list(actor);
  }

  @ApiOperation({
    summary: 'Get current open account for the cashier register',
  })
  @Get('current-account')
  @Roles(Role.CASHIER)
  getCurrentAccount(@CurrentUser() actor: AuthUser) {
    return this.registersService.getCurrentAccount(actor);
  }

  @ApiOperation({
    summary:
      'Get payment summary (cash, card, bank transfer, credit, refunds, voided) for the current open register account',
  })
  @Get('current-account-today-payment-summary')
  @Roles(Role.CASHIER)
  currentAccountPaymentSummary(@CurrentUser() actor: AuthUser) {
    return this.registersService.currentAccountPaymentSummary(actor);
  }

  @ApiOperation({
    summary: 'List all orders under the current open register account',
  })
  @Get('current-account/orders')
  @Roles(Role.CASHIER)
  getAccountOrders(
    @CurrentUser() actor: AuthUser,
    @Query('pending') pending?: string,
  ) {
    return this.registersService.getAccountOrders(actor, pending === 'true');
  }

  @ApiOperation({
    summary: 'Log a cash movement (in/out) for the current register account',
  })
  @Post('cash-movement')
  @Roles(Role.CASHIER)
  logCashMovement(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateCashMovementDto,
  ) {
    return this.registersService.logCashMovement(actor, dto);
  }

  @ApiOperation({
    summary: 'Close the current open account for the cashier register',
  })
  @Post('close-account')
  @Roles(Role.CASHIER)
  closeAccount(@CurrentUser() actor: AuthUser, @Body() dto: CloseAccountDto) {
    return this.registersService.closeAccount(actor, dto);
  }

  @ApiOperation({ summary: 'Update register details (restaurant admin)' })
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateRegisterDto,
  ) {
    return this.registersService.update(actor, id, dto);
  }
}
