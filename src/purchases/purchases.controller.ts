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
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { PurchaseCreditSettlementDto } from './dto/credit-settlement.dto';
import {
  CancelPurchaseReturnDto,
  CreatePurchaseReturnDto,
} from './dto/purchase-return.dto';
import { PurchaseReturnsService } from './purchase-returns.service';
import { CreatePurchaseDto } from './dto/create-purchase.dto';
import { SavePurchaseDraftDto } from './dto/save-purchase-draft.dto';
import { PurchasesService } from './purchases.service';

@ApiTags('Purchases')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.RESTAURANT_ADMIN)
@Controller('purchases')
export class PurchasesController {
  constructor(
    private readonly purchasesService: PurchasesService,
    private readonly purchaseReturnsService: PurchaseReturnsService,
  ) {}

  @ApiOperation({ summary: 'List all purchases for this restaurant' })
  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('registerId') registerId?: string,
  ) {
    return this.purchasesService.list(actor, registerId);
  }

  @ApiOperation({
    summary: 'List purchase drafts for this restaurant',
    description:
      'Returns drafts (latest first) that can be resumed after unexpected page close/crash.',
  })
  @Get('drafts')
  listDrafts(@CurrentUser() actor: AuthUser) {
    return this.purchasesService.listDrafts(actor);
  }

  @ApiOperation({
    summary: 'Get one purchase draft by id',
    description: 'Loads a saved draft payload for form rehydration.',
  })
  @ApiParam({ name: 'id', description: 'Draft id' })
  @Get('drafts/:id')
  getDraft(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.purchasesService.getDraftById(actor, id);
  }

  @ApiOperation({
    summary: 'Create purchase draft for autosave workflows',
    description:
      'Creates a new draft record. Payload can be partial/incomplete while user is typing.',
  })
  @ApiBody({
    type: SavePurchaseDraftDto,
    required: false,
    examples: {
      emptyDraft: {
        summary: 'Create empty draft',
        value: {},
      },
      partialDraft: {
        summary: 'Create partial draft payload',
        value: {
          payload: {
            supplierId: 'sup_123',
            receiveDate: '2026-04-16T10:00:00.000Z',
            paymentMethod: 'CREDIT',
            notes: 'Initial draft from autosave',
          },
        },
      },
    },
  })
  @Post('drafts')
  createDraft(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SavePurchaseDraftDto,
  ) {
    return this.purchasesService.createDraft(actor, dto);
  }

  @ApiOperation({
    summary: 'Update purchase draft payload',
    description:
      'Replaces draft payload with the latest form snapshot from frontend autosave.',
  })
  @ApiParam({ name: 'id', description: 'Draft id' })
  @ApiBody({
    type: SavePurchaseDraftDto,
    required: false,
    examples: {
      autosaveSnapshot: {
        summary: 'Autosave snapshot',
        value: {
          payload: {
            supplierId: 'sup_123',
            receiveDate: '2026-04-16T10:00:00.000Z',
            paymentMethod: 'CREDIT',
            creditDueDate: '2026-04-30T00:00:00.000Z',
            subTotal: 1200,
            items: [
              {
                inventoryItemId: 'inv_tomato',
                itemName: 'Tomato',
                quantity: 10,
                purchasePrice: 80,
                sellingPrice: 95,
                total: 800,
              },
            ],
          },
        },
      },
    },
  })
  @Patch('drafts/:id')
  updateDraft(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: SavePurchaseDraftDto,
  ) {
    return this.purchasesService.updateDraft(actor, id, dto);
  }

  @ApiOperation({
    summary:
      'Create purchase with line items (restaurant admin only). CREDIT purchases must include creditDueDate.',
    description:
      'Creates a finalized purchase immediately (updates stock and creates inventory movements). For autosave use draft endpoints.',
  })
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreatePurchaseDto) {
    return this.purchasesService.create(actor, dto);
  }

  @ApiOperation({
    summary:
      'Post a draft into a finalized purchase. This applies stock movements and deletes the draft.',
    description:
      'Validates draft payload as full CreatePurchase request, creates purchase, applies inventory changes, then removes the draft.',
  })
  @ApiParam({ name: 'id', description: 'Draft id to post' })
  @Patch('drafts/:id/post')
  postDraft(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.purchasesService.postDraft(actor, id);
  }

  @ApiOperation({
    summary:
      'Settle credit for a purchase (partial or full). Appends PurchasePayment and updates paymentStatus.',
  })
  @Patch(':id/credit-settlement')
  settleCredit(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: PurchaseCreditSettlementDto,
  ) {
    return this.purchasesService.settleCredit(actor, id, dto);
  }

  @ApiOperation({ summary: 'List returns recorded against a purchase' })
  @ApiParam({ name: 'id', description: 'Purchase id' })
  @Get(':id/returns')
  listReturns(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.purchaseReturnsService.listForPurchase(actor, id);
  }

  @ApiOperation({
    summary:
      'Return purchased goods to the supplier. Removes stock, reduces what is owed first and records any refund (cash into an open register, or bank transfer).',
  })
  @ApiParam({ name: 'id', description: 'Purchase id' })
  @Post(':id/returns')
  createReturn(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreatePurchaseReturnDto,
  ) {
    return this.purchaseReturnsService.create(actor, id, dto);
  }

  @ApiOperation({
    summary:
      'Cancel a purchase return: puts the stock back and reverses its effect on the balance. Blocked when its cash refund register session is closed.',
  })
  @ApiParam({ name: 'returnId', description: 'Purchase return id' })
  @Patch('returns/:returnId/cancel')
  cancelReturn(
    @CurrentUser() actor: AuthUser,
    @Param('returnId') returnId: string,
    @Body() dto: CancelPurchaseReturnDto,
  ) {
    return this.purchaseReturnsService.cancel(actor, returnId, dto);
  }
}
