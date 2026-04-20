import {
  Body,
  Controller,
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
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import { TablesService } from './tables.service';

@ApiTags('Tables')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('tables')
export class TablesController {
  constructor(private readonly tablesService: TablesService) {}

  @ApiOperation({ summary: 'Create table (restaurant admin)' })
  @Roles(Role.RESTAURANT_ADMIN)
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateTableDto) {
    return this.tablesService.create(actor, dto);
  }

  @ApiOperation({ summary: 'List tables for this restaurant' })
  @Roles(Role.RESTAURANT_ADMIN, Role.CASHIER, Role.WAITER)
  @Get()
  list(@CurrentUser() actor: AuthUser) {
    return this.tablesService.list(actor);
  }

  @ApiOperation({ summary: 'Update table details (restaurant admin)' })
  @Roles(Role.RESTAURANT_ADMIN)
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTableDto,
  ) {
    return this.tablesService.update(actor, id, dto);
  }
}
