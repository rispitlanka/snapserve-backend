import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { CashierNotesService } from './cashier-notes.service';
import { CreateCashierNoteDto } from './dto/create-cashier-note.dto';
import { UpdateCashierNoteDto } from './dto/update-cashier-note.dto';

@ApiTags('Cashier Notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CASHIER)
@Controller('cashier-notes')
export class CashierNotesController {
  constructor(private readonly cashierNotesService: CashierNotesService) {}

  @ApiOperation({ summary: 'Create a personal cashier note' })
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateCashierNoteDto) {
    return this.cashierNotesService.create(actor, dto);
  }

  @ApiOperation({ summary: 'List notes created by the current cashier' })
  @Get()
  list(@CurrentUser() actor: AuthUser) {
    return this.cashierNotesService.list(actor);
  }

  @ApiOperation({ summary: 'Get one of the current cashier notes' })
  @Get(':id')
  getOne(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.cashierNotesService.getOne(actor, id);
  }

  @ApiOperation({ summary: 'Update one of the current cashier notes' })
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCashierNoteDto,
  ) {
    return this.cashierNotesService.update(actor, id, dto);
  }

  @ApiOperation({ summary: 'Delete one of the current cashier notes' })
  @Delete(':id')
  remove(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.cashierNotesService.remove(actor, id);
  }
}
