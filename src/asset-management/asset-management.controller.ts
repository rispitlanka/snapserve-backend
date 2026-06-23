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
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { AssetManagementService } from './asset-management.service';
import { CreateAssetCategoryDto } from './dto/create-asset-category.dto';
import { CreateAssetItemDto } from './dto/create-asset-item.dto';
import { CreateAssetLocationDto } from './dto/create-asset-location.dto';
import { CreateAssetTransactionDto } from './dto/create-asset-transaction.dto';
import { UpdateAssetItemDto } from './dto/update-asset-item.dto';
import { UpdateAssetTransactionDto } from './dto/update-asset-transaction.dto';

@ApiTags('Asset Management')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('asset-management')
export class AssetManagementController {
  constructor(private readonly service: AssetManagementService) {}

  // ── Categories ────────────────────────────────────────────────────────────

  @ApiOperation({ summary: 'Create asset category' })
  @ApiBody({ type: CreateAssetCategoryDto })
  @Post('categories')
  createCategory(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateAssetCategoryDto,
  ) {
    return this.service.createCategory(actor, dto);
  }

  @ApiOperation({ summary: 'List asset categories' })
  @Get('categories')
  listCategories(@CurrentUser() actor: AuthUser) {
    return this.service.listCategories(actor);
  }

  @ApiOperation({ summary: 'Delete asset category' })
  @Delete('categories/:id')
  deleteCategory(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.service.deleteCategory(actor, id);
  }

  // ── Locations ─────────────────────────────────────────────────────────────

  @ApiOperation({ summary: 'Create asset location' })
  @ApiBody({ type: CreateAssetLocationDto })
  @Post('locations')
  createLocation(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateAssetLocationDto,
  ) {
    return this.service.createLocation(actor, dto);
  }

  @ApiOperation({ summary: 'List asset locations' })
  @Get('locations')
  listLocations(@CurrentUser() actor: AuthUser) {
    return this.service.listLocations(actor);
  }

  @ApiOperation({ summary: 'Delete asset location' })
  @Delete('locations/:id')
  deleteLocation(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.service.deleteLocation(actor, id);
  }

  // ── Items ─────────────────────────────────────────────────────────────────

  @ApiOperation({ summary: 'Create asset item' })
  @ApiBody({ type: CreateAssetItemDto })
  @Post('items')
  createItem(@CurrentUser() actor: AuthUser, @Body() dto: CreateAssetItemDto) {
    return this.service.createItem(actor, dto);
  }

  @ApiOperation({ summary: 'List all asset items' })
  @Get('items')
  listItems(@CurrentUser() actor: AuthUser) {
    return this.service.listItems(actor);
  }

  @ApiOperation({ summary: 'Get asset item with transaction history' })
  @Get('items/:id')
  getItem(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.service.getItem(actor, id);
  }

  @ApiOperation({ summary: 'Update asset item' })
  @ApiBody({ type: UpdateAssetItemDto })
  @Patch('items/:id')
  updateItem(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAssetItemDto,
  ) {
    return this.service.updateItem(actor, id, dto);
  }

  @ApiOperation({ summary: 'Delete asset item and all its transactions' })
  @Delete('items/:id')
  deleteItem(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.service.deleteItem(actor, id);
  }

  // ── Transactions ──────────────────────────────────────────────────────────

  @ApiOperation({ summary: 'Record an ADD or DEDUCT transaction for an item' })
  @ApiBody({ type: CreateAssetTransactionDto })
  @Post('items/:itemId/transactions')
  createTransaction(
    @CurrentUser() actor: AuthUser,
    @Param('itemId') itemId: string,
    @Body() dto: CreateAssetTransactionDto,
  ) {
    return this.service.createTransaction(actor, itemId, dto);
  }

  @ApiOperation({ summary: 'List transactions for an asset item' })
  @Get('items/:itemId/transactions')
  listTransactions(
    @CurrentUser() actor: AuthUser,
    @Param('itemId') itemId: string,
  ) {
    return this.service.listTransactions(actor, itemId);
  }

  @ApiOperation({
    summary: 'Update a transaction (recalculates item quantity)',
  })
  @ApiBody({ type: UpdateAssetTransactionDto })
  @Patch('transactions/:id')
  updateTransaction(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAssetTransactionDto,
  ) {
    return this.service.updateTransaction(actor, id, dto);
  }

  @ApiOperation({
    summary: 'Delete a transaction (reverses its effect on quantity)',
  })
  @Delete('transactions/:id')
  deleteTransaction(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.service.deleteTransaction(actor, id);
  }
}
