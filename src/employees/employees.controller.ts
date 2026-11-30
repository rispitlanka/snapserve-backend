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
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { ListEmployeesQueryDto } from './dto/list-employees-query.dto';
import { ResignEmployeeDto } from './dto/resign-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { EmployeesService } from './employees.service';

/**
 * Staff records (not logins). Restaurant admin only: cashiers and waiters get
 * 403 on every route here, because these rows carry salaries and NIC numbers.
 */
@ApiTags('Employees')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @ApiOperation({
    summary: 'List employees with their outstanding advance balance',
  })
  @Get()
  list(@CurrentUser() actor: AuthUser, @Query() query: ListEmployeesQueryDto) {
    return this.employeesService.list(actor, query);
  }

  @ApiOperation({
    summary: 'Designations in use (for filters and suggestions)',
  })
  @Get('designations')
  designations(@CurrentUser() actor: AuthUser) {
    return this.employeesService.designations(actor);
  }

  @ApiOperation({ summary: 'Create employee; the EMP-0001 code is generated' })
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateEmployeeDto) {
    return this.employeesService.create(actor, dto);
  }

  @ApiOperation({
    summary:
      'Profile, this month’s attendance totals, open advances and recent payslips',
  })
  @Get(':id/summary')
  summary(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.employeesService.summary(actor, id);
  }

  @ApiOperation({ summary: 'Get one employee' })
  @Get(':id')
  getById(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.employeesService.getById(actor, id);
  }

  @ApiOperation({ summary: 'Edit employee profile and pay' })
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employeesService.update(actor, id, dto);
  }

  @ApiOperation({
    summary:
      'Mark resigned or terminated with a leaving date; returns the outstanding advance balance',
  })
  @Post(':id/resign')
  resign(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResignEmployeeDto,
  ) {
    return this.employeesService.resign(actor, id, dto);
  }

  @ApiOperation({ summary: 'Make a resigned employee active again' })
  @Post(':id/reinstate')
  reinstate(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.employeesService.reinstate(actor, id);
  }
}
