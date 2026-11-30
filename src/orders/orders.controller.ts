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
import { CreateOrderDto } from './dto/create-order.dto';
import { CreateWaiterOrderDto } from './dto/create-waiter-order.dto';
import { CloseOrderDto } from './dto/close-order.dto';
import {
  CreditSettlementDto,
  BulkCreditSettlementDto,
} from './dto/credit-settlement.dto';
import { MarkKotPrintedDto } from './dto/kot.dto';
import { CreateClearedOrderDto } from './dto/create-cleared-order.dto';
import { MarkWasteDto } from './dto/mark-waste.dto';
import { MergeOrdersDto } from './dto/merge-orders.dto';
import { MoveTableDto } from './dto/move-table.dto';
import { RefundOrderDto } from './dto/refund-order.dto';
import { SplitOrderDto } from './dto/split-order.dto';
import { TopSellingItemsQueryDto } from './dto/top-selling-items-query.dto';
import { OrdersService } from './orders.service';

@ApiTags('Orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @ApiOperation({
    summary:
      'Create completed order (cashier). Deducts inventory from menu + addon ingredients; may return stock warnings.',
  })
  @Roles(Role.CASHIER)
  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateOrderDto) {
    return this.ordersService.create(actor, dto);
  }

  @ApiOperation({
    summary:
      'Waiter places a pending order on the selected register. Customer name is required; mobile is optional. The cashier on that register sees it as a pending bill.',
  })
  @Roles(Role.WAITER)
  @Post('waiter')
  createWaiterOrder(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateWaiterOrderDto,
  ) {
    return this.ordersService.createWaiterOrder(actor, dto);
  }

  @ApiOperation({
    summary:
      'List pending open orders placed by the current waiter. Closed, voided, and paid bills are excluded.',
  })
  @Roles(Role.WAITER)
  @Get(['waiter-pending', 'waiter/pending'])
  listWaiterPendingOrders(@CurrentUser() actor: AuthUser) {
    return this.ordersService.listWaiterPendingOrders(actor);
  }

  @ApiOperation({
    summary: 'Decline/deny a pending public order (cashier/admin)',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch('public/:id/decline')
  declinePublicOrder(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.ordersService.declinePublicOrder(actor, id);
  }

  @ApiOperation({
    summary:
      'Update an existing draft order. Replaces lines, restores old inventory, and deducts new inventory.',
  })
  @Roles(Role.CASHIER, Role.WAITER)
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateOrderDto,
  ) {
    return this.ordersService.updateOrder(actor, id, dto);
  }

  @ApiOperation({ summary: 'List orders for this restaurant' })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Get()
  list(@CurrentUser() actor: AuthUser) {
    return this.ordersService.list(actor);
  }

  @ApiOperation({
    summary:
      'List all pending public orders for this restaurant (cashier/admin)',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Get('public-pending')
  listPendingPublicOrders(@CurrentUser() actor: AuthUser) {
    return this.ordersService.listPendingPublicOrders(actor);
  }

  @ApiOperation({
    summary:
      'List sales (successful SALE orders) with invoice and financial columns',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Get('sales')
  listSales(@CurrentUser() actor: AuthUser) {
    return this.ordersService.listSales(actor);
  }

  @ApiOperation({
    summary:
      'Get current date payment summary: payment received, cash, card, bank transfer, and credit sales',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Get('today-payment-summary')
  todayPaymentSummary(@CurrentUser() actor: AuthUser) {
    return this.ordersService.todayPaymentSummary(actor);
  }

  @ApiOperation({
    summary:
      'Save a cleared-order snapshot after KOT print when the cashier clears Current Order',
  })
  @Roles(Role.CASHIER)
  @Post('cleared')
  createClearedOrder(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateClearedOrderDto,
  ) {
    return this.ordersService.createClearedOrder(actor, dto);
  }

  @ApiOperation({
    summary:
      'List cleared orders (KOT printed then cleared from Current Order)',
  })
  @Roles(Role.RESTAURANT_ADMIN)
  @Get('cleared')
  listClearedOrders(@CurrentUser() actor: AuthUser) {
    return this.ordersService.listClearedOrders(actor);
  }

  @ApiOperation({
    summary:
      'Get top-selling menu items by quantity sold within a date range (excludes voided orders and returned quantities)',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Get('top-selling-items')
  getTopSellingItems(
    @CurrentUser() actor: AuthUser,
    @Query() query: TopSellingItemsQueryDto,
  ) {
    return this.ordersService.getTopSellingItems(actor, query);
  }

  @ApiOperation({
    summary: 'Get details of a public order by ID (cashier/admin)',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Get('public/:id')
  getPublicOrderById(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.ordersService.getPublicOrderById(actor, id);
  }

  @ApiOperation({
    summary:
      'Share link data for the public bill page: invoiceId, restaurantId and a signed token. Accepts the order id or invoice id.',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Get(':id/public-bill-link')
  getPublicBillLink(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.ordersService.getPublicBillLink(actor, id);
  }

  @ApiOperation({ summary: 'Get an order by id for this restaurant' })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN, Role.WAITER)
  @Get(':id')
  getById(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.ordersService.getById(actor, id);
  }

  @ApiOperation({
    summary: 'Void order and restore inventory from ingredient consumption',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/void')
  voidOrder(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.ordersService.voidOrder(actor, id);
  }

  @ApiOperation({
    summary:
      'Mark completed unpaid order as waste (cashier/admin). Keeps stock deduction and excludes from sales via orderType.',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/waste')
  markWaste(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: MarkWasteDto,
  ) {
    return this.ordersService.markWaste(actor, id, dto.reason);
  }

  @ApiOperation({
    summary:
      'Settle credit for an invoice (partial or full). Appends OrderPayment and updates paymentStatus when fully paid.',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/credit-settlement')
  settleCredit(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreditSettlementDto,
  ) {
    return this.ordersService.settleCredit(actor, id, dto);
  }

  @ApiOperation({
    summary:
      'Settle credit for multiple invoices concurrently for a single customer.',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Post('bulk-credit-settlement')
  bulkSettleCredit(
    @CurrentUser() actor: AuthUser,
    @Body() dto: BulkCreditSettlementDto,
  ) {
    return this.ordersService.bulkSettleCredit(actor, dto);
  }

  @ApiOperation({
    summary:
      'Refund returned items for an order. Cash refunds deduct from the order register so the next opening balance is reduced.',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/refund')
  refund(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: RefundOrderDto,
  ) {
    return this.ordersService.refundOrder(actor, id, dto);
  }

  @ApiOperation({
    summary:
      'Close an open bill. By default requires paymentStatus=PAID unless force=true (admin only).',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/close')
  closeOrder(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: CloseOrderDto,
  ) {
    return this.ordersService.closeOrder(actor, id, dto);
  }

  @ApiOperation({
    summary: 'Move an open dine-in bill to another available table',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/move-table')
  moveTable(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: MoveTableDto,
  ) {
    return this.ordersService.moveTable(actor, id, dto);
  }

  @ApiOperation({
    summary:
      'Merge one open dine-in bill into another open dine-in bill and close the source bill',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/merge')
  mergeOrders(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: MergeOrdersDto,
  ) {
    return this.ordersService.mergeOrders(actor, id, dto);
  }

  @ApiOperation({
    summary: 'Split selected lines from an open bill into a new open bill',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN)
  @Patch(':id/split')
  splitOrder(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: SplitOrderDto,
  ) {
    return this.ordersService.splitOrder(actor, id, dto);
  }

  @ApiOperation({
    summary:
      'Mark order lines as KOT printed and return kitchen-facing lines for the bill',
  })
  @Roles(Role.CASHIER, Role.RESTAURANT_ADMIN, Role.WAITER)
  @Patch(':id/kot/print')
  markKotPrinted(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: MarkKotPrintedDto,
  ) {
    return this.ordersService.markKotPrinted(actor, id, dto);
  }
}
