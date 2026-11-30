import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
import { AdvancesService } from './advances.service';
import { CreateAdvanceDto, ListAdvancesQueryDto } from './dto/advance.dto';

/** Salary advances. Restaurant admin only. */
@ApiTags('Salary advances')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('advances')
export class AdvancesController {
  constructor(private readonly advancesService: AdvancesService) {}

  @ApiOperation({ summary: 'List advances with balances' })
  @Get()
  list(@CurrentUser() actor: AuthUser, @Query() query: ListAdvancesQueryDto) {
    return this.advancesService.list(actor, query);
  }

  @ApiOperation({
    summary: 'Registers with an open session (where cash can be paid out)',
  })
  @Get('open-registers')
  openRegisters(@CurrentUser() actor: AuthUser) {
    return this.advancesService.openRegisters(actor);
  }

  @ApiOperation({
    summary:
      'Record an advance and its expense in one transaction. Send an idempotencyKey to make retries safe.',
  })
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateAdvanceDto) {
    return this.advancesService.create(actor, dto);
  }

  @ApiOperation({
    summary:
      'Void an advance with no recovery yet, deleting its expense. Refused after its register session closes.',
  })
  @Delete(':id')
  void(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.advancesService.void(actor, id);
  }
}
