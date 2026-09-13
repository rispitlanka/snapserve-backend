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
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { CreateExpenseCategoryDto } from './dto/create-expense-category.dto';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { UpdateExpenseCategoryDto } from './dto/update-expense-category.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import { ExpensesService } from './expenses.service';

@ApiTags('Expenses')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  @ApiOperation({
    summary: 'List expense categories',
    description:
      'Returns restaurant-managed expense categories. Built-in defaults are created automatically if the restaurant has none.',
  })
  @Get('categories')
  listCategories(@CurrentUser() actor: AuthUser) {
    return this.expensesService.listCategories(actor);
  }

  @ApiOperation({
    summary: 'Create expense category',
    description: 'Add a named expense category for this restaurant.',
  })
  @ApiBody({ type: CreateExpenseCategoryDto })
  @Post('categories')
  createCategory(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateExpenseCategoryDto,
  ) {
    return this.expensesService.createCategory(actor, dto);
  }

  @ApiOperation({
    summary: 'Update expense category',
    description: 'Rename a category or toggle its active status.',
  })
  @ApiBody({ type: UpdateExpenseCategoryDto })
  @Patch('categories/:id')
  updateCategory(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateExpenseCategoryDto,
  ) {
    return this.expensesService.updateCategory(actor, id, dto);
  }

  @ApiOperation({
    summary: 'Delete expense category',
    description:
      'Removes an unused category. Categories that still have expenses cannot be deleted.',
  })
  @Delete('categories/:id')
  deleteCategory(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.expensesService.deleteCategory(actor, id);
  }

  @ApiOperation({
    summary: 'Create expense',
    description:
      'Send categoryId from GET /expenses/categories. The previous category enum string is still accepted for compatibility.',
  })
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateExpenseDto) {
    return this.expensesService.create(actor, dto);
  }

  @ApiOperation({ summary: 'List all expenses for this restaurant' })
  @Get()
  list(@CurrentUser() actor: AuthUser) {
    return this.expensesService.list(actor);
  }

  @ApiOperation({ summary: 'Update expense' })
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.expensesService.update(actor, id, dto);
  }

  @ApiOperation({ summary: 'Delete expense' })
  @Delete(':id')
  remove(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.expensesService.remove(actor, id);
  }
}
