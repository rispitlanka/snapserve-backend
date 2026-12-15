import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CustomerLoyaltyTxnType,
  InventoryMovementKind,
  MenuType,
  OrderAuditEventType,
  OrderPayMethod,
  OrderPaymentStatus,
  OrderStatus,
  OrderType,
  Prisma,
  Role,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { getPublicErrorMessage } from '../common/utils/prisma-error-mapper';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { CloseOrderDto } from './dto/close-order.dto';
import {
  CreditSettlementDto,
  BulkCreditSettlementDto,
} from './dto/credit-settlement.dto';
import { MarkKotPrintedDto } from './dto/kot.dto';
import { MergeOrdersDto } from './dto/merge-orders.dto';
import { MoveTableDto } from './dto/move-table.dto';
import { RefundOrderDto } from './dto/refund-order.dto';
import { SplitOrderDto } from './dto/split-order.dto';
import { TopSellingItemsQueryDto } from './dto/top-selling-items-query.dto';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { CreateWaiterOrderDto } from './dto/create-waiter-order.dto';
import { CreateClearedOrderDto } from './dto/create-cleared-order.dto';
import { findInnermostZone } from '../restaurants/delivery-zone.util';
import {
  signPublicBillToken,
  verifyPublicBillToken,
} from './public-bill-token';

const orderInclude = {
  lines: { include: { addons: true } },
  payments: true,
  refunds: true,
  extraCharges: true,
  placedBy: { select: { id: true, name: true } },
  receivedBy: { select: { id: true, name: true } },
  waiter: { select: { id: true, name: true } },
  wastedBy: { select: { id: true, name: true } },
  closedBy: { select: { id: true, name: true } },
  register: true,
  table: true,
  customer: true,
} as const;

/** Lines the POS needs to sync KOT ids. Kept small so the write transaction stays short. */
const orderWriteInclude = {
  lines: { include: { addons: true } },
} as const;

type MenuItemWithRecipe = Prisma.MenuItemGetPayload<{
  include: {
    ingredients: true;
    variants: {
      include: {
        ingredients: true;
        variant: { select: { name: true } };
      };
    };
  };
}>;

type AddonWithRecipe = Prisma.MenuItemAddonGetPayload<{
  include: { ingredients: true };
}>;

type OrderWithDetails = Prisma.OrderGetPayload<{
  include: typeof orderInclude;
}>;

/** Neon pooler + sequential inventory writes often exceed Prisma's 5s default. */
const ORDER_TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 30_000,
} as const;

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  private formatInvoiceId(sequence: number): string {
    // Keep at least 6 digits; automatically expands to 7+ beyond 999999.
    return `INV-${String(sequence).padStart(6, '0')}`;
  }

  private decimalToNumber(value: Prisma.Decimal): number {
    return Number(value.toFixed(2));
  }

  private orderPaidTotal(
    payments: { amount: Prisma.Decimal }[],
  ): Prisma.Decimal {
    return payments.reduce(
      (sum, p) => sum.add(new Prisma.Decimal(p.amount.toString())),
      new Prisma.Decimal(0),
    );
  }

  /**
   * Refunds deduct from the order's register drawer.
   * If that register is open, the refund lands on the current account.
   * If it is closed, the last closed on-hand is reduced so the next opening balance drops.
   */
  private async resolveRefundRegisterAccount(
    restaurantId: string,
    orderRegisterId: string | null,
    actorRegisterId: string | null,
  ): Promise<{ id: string; isOpen: boolean } | null> {
    const registerId = orderRegisterId ?? actorRegisterId;
    if (!registerId) {
      return null;
    }

    const openAccount = await this.prisma.registerAccount.findFirst({
      where: { registerId, restaurantId, closedAt: null },
      select: { id: true },
    });
    if (openAccount) {
      return { id: openAccount.id, isOpen: true };
    }

    const lastClosed = await this.prisma.registerAccount.findFirst({
      where: { registerId, restaurantId, closedAt: { not: null } },
      orderBy: { closedAt: 'desc' },
      select: { id: true },
    });
    if (lastClosed) {
      return { id: lastClosed.id, isOpen: false };
    }

    return null;
  }

  private orderCreditOutstanding(order: {
    totalAmount: Prisma.Decimal;
    returnedAmount: Prisma.Decimal;
    payments: { amount: Prisma.Decimal }[];
  }): Prisma.Decimal {
    const due = new Prisma.Decimal(order.totalAmount.toString()).sub(
      new Prisma.Decimal(order.returnedAmount.toString()),
    );
    const paid = this.orderPaidTotal(order.payments);
    const out = due.sub(paid);
    return out.lt(0) ? new Prisma.Decimal(0) : out;
  }

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private async assertUserInRestaurant(
    userId: string,
    restaurantId: string,
  ): Promise<void> {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, restaurantId },
      select: { id: true },
    });
    if (!u) {
      throw new BadRequestException('User is not valid for this restaurant.');
    }
  }

  private async assertRegisterForCreate(
    actor: AuthUser,
    restaurantId: string,
  ): Promise<string> {
    if (!actor.registerId) {
      throw new ForbiddenException(
        actor.role === Role.WAITER
          ? 'Waiter must select a register before creating orders.'
          : 'Cashier must select a register before creating orders.',
      );
    }

    if (actor.role === Role.WAITER) {
      const register = await this.prisma.register.findFirst({
        where: {
          id: actor.registerId,
          restaurantId,
          isActive: true,
        },
        select: { id: true },
      });
      if (!register) {
        throw new ForbiddenException('Selected register is not available.');
      }
      return actor.registerId;
    }

    const register = await this.prisma.register.findUnique({
      where: { id: actor.registerId },
      include: { occupiedBySession: true },
    });
    if (
      !register ||
      register.restaurantId !== restaurantId ||
      !register.occupiedBySession ||
      register.occupiedBySession.cashierUserId !== actor.sub ||
      register.occupiedBySession.endedAt !== null
    ) {
      throw new ForbiddenException('Register session is not active.');
    }
    return actor.registerId;
  }

  private assertWaiterCanAccessOrder(
    actor: AuthUser,
    order: { waiterUserId: string | null; placedByUserId: string },
  ): void {
    if (actor.role !== Role.WAITER) {
      return;
    }
    if (
      order.waiterUserId !== actor.sub &&
      order.placedByUserId !== actor.sub
    ) {
      throw new ForbiddenException('Waiters can only access their own orders.');
    }
  }

  private async assertWaiterInRestaurant(
    waiterUserId: string,
    restaurantId: string,
  ): Promise<void> {
    const waiter = await this.prisma.user.findFirst({
      where: { id: waiterUserId, restaurantId },
      select: { id: true, role: true },
    });
    if (!waiter || waiter.role !== Role.WAITER) {
      throw new BadRequestException('Waiter is not valid for this restaurant.');
    }
  }

  private orderInclude = orderInclude;
  private orderWriteInclude = orderWriteInclude;

  private createAuditEventOp(
    orderId: string,
    restaurantId: string,
    actorUserId: string | null,
    eventType: OrderAuditEventType,
    note?: string,
    payload?: Prisma.InputJsonValue,
  ) {
    return this.prisma.orderAuditEvent.create({
      data: {
        orderId,
        restaurantId,
        actorUserId: actorUserId ?? undefined,
        eventType,
        note,
        payload,
      },
    });
  }

  private lockTableForOrderOp(
    tableId: string,
    orderId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return db.diningTable.updateMany({
      where: {
        id: tableId,
        isActive: true,
        occupiedOrderId: null,
      },
      data: { isOccupied: true, occupiedOrderId: orderId },
    });
  }

  private releaseTableForOrderOp(
    tableId: string,
    orderId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return db.diningTable.updateMany({
      where: { id: tableId, occupiedOrderId: orderId },
      data: { isOccupied: false, occupiedOrderId: null },
    });
  }

  private isPaymentFinalized(paymentStatus: OrderPaymentStatus): boolean {
    return (
      paymentStatus === OrderPaymentStatus.PAID ||
      paymentStatus === OrderPaymentStatus.CREDIT
    );
  }

  /** Dine-in with a table stays OPEN after any payment; table is only held while unpaid. */
  private shouldKeepBillOpen(args: {
    saleType: MenuType;
    paymentStatus: OrderPaymentStatus;
    hasTable: boolean;
    actorRole: Role;
  }): boolean {
    if (args.saleType === MenuType.DINEIN && args.hasTable) {
      return true;
    }
    if (args.paymentStatus === OrderPaymentStatus.PAID) {
      return false;
    }
    return args.actorRole === Role.WAITER || args.saleType === MenuType.DINEIN;
  }

  private shouldOccupyTable(args: {
    saleType: MenuType;
    paymentStatus: OrderPaymentStatus;
    hasTable: boolean;
  }): boolean {
    return (
      args.saleType === MenuType.DINEIN &&
      args.hasTable &&
      !this.isPaymentFinalized(args.paymentStatus)
    );
  }

  /**
   * Share link data for a bill: the invoice id, restaurant id and signed token
   * the public bill page needs. Accepts either the order's database id or its
   * invoice id, scoped to the caller's restaurant.
   */
  async getPublicBillLink(actor: AuthUser, idOrInvoiceId: string) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.order.findFirst({
      where: {
        restaurantId,
        OR: [{ id: idOrInvoiceId }, { invoiceId: idOrInvoiceId }],
      },
      select: { invoiceId: true },
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    return {
      invoiceId: order.invoiceId,
      restaurantId,
      token: signPublicBillToken(restaurantId, order.invoiceId),
    };
  }

  async getPublicBill(invoiceId: string, restaurantId: string, token?: string) {
    // Same 404 for a missing token, a wrong token and a missing invoice, so the
    // endpoint can't be used to probe which invoice numbers exist.
    if (
      !invoiceId ||
      !restaurantId ||
      !verifyPublicBillToken(restaurantId, invoiceId, token)
    ) {
      throw new NotFoundException('Invoice not found');
    }

    const order = await this.prisma.order.findUnique({
      where: { restaurantId_invoiceId: { restaurantId, invoiceId } },
      include: {
        ...this.orderInclude,
        restaurant: {
          select: {
            id: true,
            name: true,
            mobileNumber: true,
            email: true,
            addressLine1: true,
            logoUrl: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Invoice not found');
    }

    const menuItemIds = order.lines.map((l) => l.menuItemId);
    const menuItems = await this.prisma.menuItem.findMany({
      where: { id: { in: menuItemIds } },
      select: { id: true, sku: true },
    });
    const skuMap = new Map(menuItems.map((m) => [m.id, m.sku]));

    const mappedLines = order.lines.map((line) => {
      const { menuItemId, ...rest } = line;
      return {
        ...rest,
        menuItemSku: skuMap.get(menuItemId) || null,
      };
    });

    const restaurantData = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { billTemplate: true },
    });

    let billTemplate = restaurantData?.billTemplate;

    if (!billTemplate) {
      const config = await this.prisma.systemConfig.findUnique({
        where: { id: 'global' },
        select: { billTemplate: true },
      });
      billTemplate = config?.billTemplate || '';
    }

    const printSetting = await this.prisma.printSetting.findUnique({
      where: { restaurantId_type: { restaurantId, type: 'BILL' } },
    });

    return {
      order: {
        ...order,
        lines: mappedLines,
      },
      template: billTemplate,
      printSettings: { settings: printSetting?.settings || {} },
    };
  }

  /**
   * Resolve recipe consumption for every line in two queries.
   * One menu-item fetch and one add-on fetch, then in-memory matching.
   */
  private async buildOrderConsumption(
    restaurantId: string,
    items: CreateOrderDto['items'],
  ): Promise<Map<string, Prisma.Decimal>> {
    const menuItemIds = [...new Set(items.map((line) => line.id))];
    const addonIds = [
      ...new Set(
        items.flatMap((line) => (line.addons ?? []).map((ad) => ad.addonId)),
      ),
    ];

    const menuItemsPromise: Promise<MenuItemWithRecipe[]> = menuItemIds.length
      ? this.prisma.menuItem.findMany({
          where: { restaurantId, id: { in: menuItemIds } },
          include: {
            ingredients: true,
            variants: {
              include: {
                ingredients: true,
                variant: { select: { name: true } },
              },
            },
          },
        })
      : Promise.resolve([]);
    const menuItemAddonsPromise: Promise<AddonWithRecipe[]> = addonIds.length
      ? this.prisma.menuItemAddon.findMany({
          where: {
            menuItemId: { in: menuItemIds },
            addonId: { in: addonIds },
          },
          include: { ingredients: true },
        })
      : Promise.resolve([]);
    const [menuItems, menuItemAddons] = await Promise.all([
      menuItemsPromise,
      menuItemAddonsPromise,
    ]);

    const menuById = new Map<string, MenuItemWithRecipe>();
    for (const item of menuItems) {
      menuById.set(item.id, item);
    }
    const addonByKey = new Map<string, AddonWithRecipe>();
    for (const addon of menuItemAddons) {
      addonByKey.set(`${addon.menuItemId}:${addon.addonId}`, addon);
    }

    const consumption = new Map<string, Prisma.Decimal>();
    const addConsume = (inventoryItemId: string, qty: Prisma.Decimal) => {
      const prev = consumption.get(inventoryItemId) ?? new Prisma.Decimal(0);
      consumption.set(inventoryItemId, prev.add(qty));
    };

    for (const line of items) {
      const menuItem = menuById.get(line.id);
      if (!menuItem) {
        throw new BadRequestException(`Menu item not found: ${line.id}`);
      }

      const qty = new Prisma.Decimal(line.quantity);
      const returned = new Prisma.Decimal(line.returnedAmount ?? 0);
      const effective = qty.sub(returned);
      if (effective.lt(0)) {
        throw new BadRequestException(
          'Returned amount cannot exceed quantity.',
        );
      }

      for (const ing of menuItem.ingredients) {
        const perUnit = new Prisma.Decimal(ing.quantity.toString());
        addConsume(ing.inventoryItemId, perUnit.mul(effective));
      }

      if (menuItem.variants.length > 0) {
        const variantId = line.variantId?.trim() ?? '';
        const sizeNames = menuItem.variants
          .map((variant) => variant.variant?.name?.trim())
          .filter((name): name is string => Boolean(name));
        const sizeList =
          sizeNames.length > 0 ? ` (${sizeNames.join(', ')})` : '';
        if (!variantId) {
          throw new BadRequestException(
            `${menuItem.name} requires a size${sizeList}. Select a size before saving the order.`,
          );
        }
        const matchingVariant = menuItem.variants.find(
          (variant) =>
            variant.id === variantId || variant.variantId === variantId,
        );
        if (!matchingVariant) {
          throw new BadRequestException(
            `${menuItem.name} size is not valid${sizeList}. Select a size before saving the order.`,
          );
        }
        for (const ing of matchingVariant.ingredients) {
          const perUnit = new Prisma.Decimal(ing.quantity.toString());
          addConsume(ing.inventoryItemId, perUnit.mul(effective));
        }
      }

      for (const ad of line.addons ?? []) {
        const mia = addonByKey.get(`${line.id}:${ad.addonId}`);
        if (!mia) {
          throw new BadRequestException(
            `Addon ${ad.addonId} is not configured for this menu item.`,
          );
        }
        const addonPortions =
          ad.quantity !== undefined
            ? new Prisma.Decimal(ad.quantity)
            : effective;
        for (const ing of mia.ingredients) {
          const per = new Prisma.Decimal(ing.quantity.toString());
          addConsume(ing.inventoryItemId, per.mul(addonPortions));
        }
      }
    }

    return consumption;
  }

  async create(actor: AuthUser, dto: CreateOrderDto) {
    const restaurantId = this.requireRestaurant(actor);
    const registerId = await this.assertRegisterForCreate(actor, restaurantId);

    const openAccount = await this.prisma.registerAccount.findFirst({
      where: { registerId, restaurantId, closedAt: null },
      select: { id: true },
    });
    if (actor.role !== Role.WAITER && !openAccount) {
      throw new ForbiddenException(
        'Register account is closed. A new account must be opened before placing orders.',
      );
    }

    const placedByUserId = dto.placedByUserId ?? actor.sub;
    const receivedByUserId = dto.receivedByUserId ?? actor.sub;
    await this.assertUserInRestaurant(placedByUserId, restaurantId);
    await this.assertUserInRestaurant(receivedByUserId, restaurantId);

    const idempotencyKey = dto.idempotencyKey?.trim();
    if (idempotencyKey) {
      const existing = await this.prisma.order.findFirst({
        where: { restaurantId, idempotencyKey },
        include: this.orderWriteInclude,
      });
      if (existing) {
        return { order: existing, warnings: [] };
      }
    }

    let tableId: string | null = null;
    let waiterUserId: string | null = null;
    let deliveryCustomerName: string | null = null;
    let deliveryCustomerMobile: string | null = null;
    let deliveryAddress: string | null = null;
    if (dto.saleType === MenuType.DINEIN) {
      if (dto.tableId) {
        const table = await this.prisma.diningTable.findFirst({
          where: { id: dto.tableId, restaurantId },
          select: { id: true, isActive: true, occupiedOrderId: true },
        });
        if (!table || !table.isActive) {
          throw new BadRequestException(
            'Table is not valid for this restaurant.',
          );
        }

        if (table.occupiedOrderId) {
          throw new BadRequestException(
            'Table is currently occupied by another open bill.',
          );
        }
      }
      if (dto.waiterUserId) {
        await this.assertWaiterInRestaurant(dto.waiterUserId, restaurantId);
      }
      tableId = dto.tableId ?? null;
      waiterUserId = dto.waiterUserId ?? null;
      deliveryCustomerName = dto.customerName?.trim() || null;
      deliveryCustomerMobile = dto.customerMobile?.trim() || null;
    } else if (dto.saleType === MenuType.DELIVERY) {
      const address = dto.deliveryAddress?.trim();
      if (!address) {
        throw new BadRequestException(
          'deliveryAddress is required for delivery orders.',
        );
      }
      deliveryCustomerName = dto.customerName?.trim() || null;
      deliveryCustomerMobile = dto.customerMobile?.trim() || null;
      deliveryAddress = address;
    } else if (dto.saleType === MenuType.TAKE_AWAY) {
      deliveryCustomerName = dto.customerName?.trim() || null;
      deliveryCustomerMobile = dto.customerMobile?.trim() || null;
    } else if (
      dto.tableId ||
      (dto.waiterUserId && actor.role !== Role.WAITER)
    ) {
      throw new BadRequestException(
        'tableId and waiterUserId are allowed only for dine-in orders.',
      );
    }

    if (actor.role === Role.WAITER) {
      waiterUserId = actor.sub;
    }

    let customerForLoyalty: {
      id: string;
      loyaltyPoints: Prisma.Decimal;
    } | null = null;
    if (dto.customer) {
      const cust = await this.prisma.customer.findFirst({
        where: {
          id: dto.customer.id,
          restaurantId,
          name: dto.customer.name,
          mobileNumber: dto.customer.mobileNumber,
        },
        select: { id: true, loyaltyPoints: true },
      });
      if (!cust) {
        throw new BadRequestException(
          'Customer does not match this restaurant.',
        );
      }
      customerForLoyalty = cust;
    }

    const restaurantSettings = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        loyaltyEnabled: true,
        loyaltyMargin: true,
        loyaltyPercentage: true,
      },
    });
    if (!restaurantSettings) {
      throw new NotFoundException('Restaurant not found.');
    }

    const pointsUsed = new Prisma.Decimal(
      (dto.loyaltyPointsUsed ?? 0).toFixed(2),
    );
    if (pointsUsed.gt(0) && !customerForLoyalty) {
      throw new BadRequestException(
        'A linked customer is required to redeem loyalty points.',
      );
    }
    if (pointsUsed.gt(0) && !restaurantSettings.loyaltyEnabled) {
      throw new BadRequestException(
        'Loyalty points cannot be redeemed because loyalty is disabled for this restaurant.',
      );
    }
    if (pointsUsed.gt(0) && customerForLoyalty) {
      const current = new Prisma.Decimal(
        customerForLoyalty.loyaltyPoints.toString(),
      );
      if (pointsUsed.gt(current)) {
        throw new BadRequestException(
          `Loyalty points exceed available balance (${this.decimalToNumber(current)}).`,
        );
      }
    }

    const totalAmountDecimal = new Prisma.Decimal(dto.totalAmount.toFixed(2));
    let pointsEarned = new Prisma.Decimal(0);
    if (
      customerForLoyalty &&
      restaurantSettings.loyaltyEnabled &&
      totalAmountDecimal.gte(
        new Prisma.Decimal(restaurantSettings.loyaltyMargin.toString()),
      )
    ) {
      const percentage = new Prisma.Decimal(
        restaurantSettings.loyaltyPercentage.toString(),
      );
      pointsEarned = totalAmountDecimal.mul(percentage).div(100);
      pointsEarned = new Prisma.Decimal(pointsEarned.toFixed(2));
    }

    const consumption = await this.buildOrderConsumption(
      restaurantId,
      dto.items,
    );

    const warnings: string[] = [];

    const invIds = [...consumption.keys()];
    const invRows =
      invIds.length > 0
        ? await this.prisma.inventoryItem.findMany({
            where: { id: { in: invIds }, restaurantId },
            select: { id: true, currentStock: true, name: true },
          })
        : [];
    const invById = new Map(invRows.map((r) => [r.id, r]));

    for (const [inventoryItemId, need] of consumption) {
      const inv = invById.get(inventoryItemId);
      if (!inv) {
        throw new BadRequestException(
          `Inventory item missing for consumption: ${inventoryItemId}`,
        );
      }
      const after = new Prisma.Decimal(inv.currentStock.toString()).sub(need);
      if (after.lt(0)) {
        warnings.push(
          `Stock negative for "${inv.name}" (${inventoryItemId}): after order ${after.toFixed(4)}.`,
        );
      }
    }

    const shouldOpenBill = this.shouldKeepBillOpen({
      saleType: dto.saleType,
      paymentStatus: dto.paymentStatus,
      hasTable: Boolean(tableId),
      actorRole: actor.role,
    });
    const shouldOccupyTable = this.shouldOccupyTable({
      saleType: dto.saleType,
      paymentStatus: dto.paymentStatus,
      hasTable: Boolean(tableId),
    });

    try {
      const order = await this.prisma.$transaction(async (tx) => {
        const seq = await tx.restaurant.update({
          where: { id: restaurantId },
          data: { invoiceSequence: { increment: 1 } },
          select: { invoiceSequence: true },
        });

        const created = await tx.order.create({
          data: {
            invoiceId: this.formatInvoiceId(Number(seq.invoiceSequence)),
            invoiceDate: new Date(),
            idempotencyKey,
            restaurantId,
            status: shouldOpenBill ? OrderStatus.OPEN : OrderStatus.CLOSED,
            orderType: OrderType.SALE,
            saleType: dto.saleType,
            paymentStatus: dto.paymentStatus,
            billTotal: new Prisma.Decimal(dto.billTotal.toFixed(2)),
            billDiscountType: dto.billDiscount?.type,
            billDiscountValue:
              dto.billDiscount !== undefined
                ? new Prisma.Decimal(dto.billDiscount.value.toFixed(2))
                : null,
            vatAmount: new Prisma.Decimal(dto.vatAmount.toFixed(2)),
            serviceChargePercent: new Prisma.Decimal(
              dto.serviceChargePercent.toFixed(2),
            ),
            serviceChargeType: dto.serviceChargeType ?? 'PERCENTAGE',
            serviceChargeValue: new Prisma.Decimal(
              (dto.serviceChargeValue ?? 0).toFixed(2),
            ),
            serviceChargeAmount: new Prisma.Decimal(
              (dto.serviceChargeAmount ?? 0).toFixed(2),
            ),
            totalAmount: new Prisma.Decimal(dto.totalAmount.toFixed(2)),
            returnedAmount: new Prisma.Decimal(
              (dto.returnedAmount ?? 0).toFixed(2),
            ),
            remarks: dto.remarks,
            registerId,
            registerAccountId: openAccount?.id ?? null,
            tableId,
            waiterUserId,
            placedByUserId,
            receivedByUserId,
            customerId: dto.customer?.id,
            customerName: deliveryCustomerName ?? dto.customer?.name ?? null,
            customerMobile:
              deliveryCustomerMobile ?? dto.customer?.mobileNumber ?? null,
            ...(deliveryAddress ? { deliveryAddress } : {}),
            loyaltyPointsUsed: pointsUsed,
            loyaltyPointsEarned: pointsEarned,
            lines: {
              create: dto.items.map((line) => {
                const effectiveQty = Math.max(
                  0,
                  line.quantity - (line.returnedAmount ?? 0),
                );
                return {
                  menuItemId: line.id,
                  menuItemName: line.name,
                  variantId: line.variantId,
                  variantName: line.variantName,
                  unitPrice: new Prisma.Decimal(line.price.toFixed(2)),
                  quantity: new Prisma.Decimal(line.quantity),
                  discount: new Prisma.Decimal(line.discount.toFixed(2)),
                  netAmount: new Prisma.Decimal(line.netAmount.toFixed(2)),
                  returnedAmount: new Prisma.Decimal(
                    (line.returnedAmount ?? 0).toString(),
                  ),
                  addons: {
                    create: (line.addons ?? []).map((a) => ({
                      addonId: a.addonId,
                      addonName: a.name,
                      addonPrice: new Prisma.Decimal(a.price.toFixed(2)),
                      quantity: new Prisma.Decimal(
                        (a.quantity ?? effectiveQty).toString(),
                      ),
                    })),
                  },
                };
              }),
            },
            payments:
              dto.payments.length > 0
                ? {
                    create: dto.payments.map((p) => ({
                      method: p.method,
                      amount: new Prisma.Decimal(p.amount.toString()),
                      registerAccountId: openAccount?.id ?? null,
                      creditSettlement: false,
                    })),
                  }
                : undefined,
            extraCharges: {
              create: dto.extraCharges.map((e) => ({
                reason: e.reason,
                amount: new Prisma.Decimal(e.amount.toFixed(2)),
              })),
            },
          },
          include: this.orderWriteInclude,
        });

        if (shouldOccupyTable && tableId) {
          const lockResult = await this.lockTableForOrderOp(
            tableId,
            created.id,
            tx,
          );
          if (lockResult.count !== 1) {
            throw new BadRequestException(
              'Table is currently occupied by another open bill.',
            );
          }
        }

        if (dto.publicOrderId) {
          await tx.publicOrder.updateMany({
            where: { id: dto.publicOrderId, restaurantId },
            data: { status: 'ACCEPTED' },
          });
        }

        const consumptionEntries = [...consumption.entries()];
        if (consumptionEntries.length > 0) {
          await Promise.all(
            consumptionEntries.map(([inventoryItemId, need]) =>
              tx.inventoryItem.update({
                where: { id: inventoryItemId },
                data: { currentStock: { decrement: need } },
              }),
            ),
          );
          await tx.inventoryMovement.createMany({
            data: consumptionEntries.map(([inventoryItemId, need]) => ({
              restaurantId,
              inventoryItemId,
              quantityDelta: need.mul(-1),
              kind: InventoryMovementKind.ORDER_USE,
              description: 'used',
              orderId: created.id,
            })),
          });
        }

        if (customerForLoyalty) {
          if (pointsUsed.gt(0)) {
            await tx.customer.update({
              where: { id: customerForLoyalty.id },
              data: { loyaltyPoints: { decrement: pointsUsed } },
            });
            await tx.customerLoyaltyTransaction.create({
              data: {
                customerId: customerForLoyalty.id,
                restaurantId,
                orderId: created.id,
                type: CustomerLoyaltyTxnType.REDEEM,
                pointsDelta: pointsUsed.mul(-1),
                description: `Redeemed on order ${created.invoiceId}`,
              },
            });
          }
          if (pointsEarned.gt(0)) {
            await tx.customer.update({
              where: { id: customerForLoyalty.id },
              data: { loyaltyPoints: { increment: pointsEarned } },
            });
            await tx.customerLoyaltyTransaction.create({
              data: {
                customerId: customerForLoyalty.id,
                restaurantId,
                orderId: created.id,
                type: CustomerLoyaltyTxnType.EARN,
                pointsDelta: pointsEarned,
                description: `Earned on order ${created.invoiceId}`,
              },
            });
          }
        }

        await tx.orderAuditEvent.create({
          data: {
            orderId: created.id,
            restaurantId,
            actorUserId: actor.sub,
            eventType: OrderAuditEventType.OPENED,
            note: shouldOpenBill ? 'Bill opened' : 'Order created and closed',
          },
        });

        return created;
      }, ORDER_TX_OPTIONS);

      return { order, warnings };
    } catch (err) {
      if (err instanceof HttpException) {
        throw err;
      }
      throw new BadRequestException(
        `Could not update inventory for this order, so the order was cancelled. ${getPublicErrorMessage(err)}`,
      );
    }
  }

  async createWaiterOrder(actor: AuthUser, dto: CreateWaiterOrderDto) {
    if (actor.role !== Role.WAITER) {
      throw new ForbiddenException('Only waiters can place waiter orders.');
    }

    const restaurantId = this.requireRestaurant(actor);
    const customerName = dto.customerName.trim();
    const customerMobile = dto.customerMobile?.trim() ?? '';
    if (!customerName) {
      throw new BadRequestException('Customer name is required.');
    }
    if (dto.saleType === MenuType.DELIVERY && !dto.deliveryAddress?.trim()) {
      throw new BadRequestException(
        'Delivery address is required for delivery orders.',
      );
    }
    if (dto.saleType !== MenuType.DINEIN && dto.tableId) {
      throw new BadRequestException(
        'tableId is allowed only for dine-in orders.',
      );
    }

    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        serviceChargeEnabled: true,
        serviceChargeType: true,
        serviceChargeValue: true,
      },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }

    const items = dto.items.map((line) => {
      const addonTotal = (line.addons ?? []).reduce(
        (sum, addon) => sum + addon.price * addon.quantity,
        0,
      );
      const netAmount = Number(
        (line.price * line.quantity + addonTotal).toFixed(2),
      );
      return {
        id: line.id,
        name: line.name,
        variantId: line.variantId,
        variantName: line.variantName,
        price: line.price,
        quantity: line.quantity,
        discount: 0,
        netAmount,
        addons: line.addons,
      };
    });

    const billTotal = Number(
      items.reduce((sum, line) => sum + line.netAmount, 0).toFixed(2),
    );

    let serviceChargePercent = 0;
    let serviceChargeValue = 0;
    let serviceChargeAmount = 0;
    if (restaurant.serviceChargeEnabled) {
      serviceChargeValue = Number(restaurant.serviceChargeValue.toString());
      if (restaurant.serviceChargeType === 'PERCENTAGE') {
        serviceChargePercent = serviceChargeValue;
        serviceChargeAmount = Number(
          new Prisma.Decimal(billTotal)
            .mul(serviceChargeValue)
            .div(100)
            .toFixed(2),
        );
      } else {
        serviceChargeAmount = Number(
          new Prisma.Decimal(serviceChargeValue).toFixed(2),
        );
      }
    }

    const computedTotal = Number(
      new Prisma.Decimal(billTotal).add(serviceChargeAmount).toFixed(2),
    );

    const customer = customerMobile
      ? await this.prisma.customer.upsert({
          where: {
            restaurantId_mobileNumber: {
              restaurantId,
              mobileNumber: customerMobile,
            },
          },
          update: { name: customerName },
          create: {
            restaurantId,
            name: customerName,
            mobileNumber: customerMobile,
          },
          select: { id: true, name: true, mobileNumber: true },
        })
      : null;

    return this.create(actor, {
      items,
      billTotal,
      vatAmount: 0,
      serviceChargePercent,
      serviceChargeType: restaurant.serviceChargeType,
      serviceChargeValue,
      serviceChargeAmount,
      extraCharges: [],
      totalAmount: computedTotal,
      saleType: dto.saleType,
      tableId: dto.tableId,
      waiterUserId: actor.sub,
      remarks: dto.remarks,
      customerName,
      customerMobile: customerMobile || undefined,
      deliveryAddress: dto.deliveryAddress,
      payments: [],
      paymentStatus: OrderPaymentStatus.PENDING,
      ...(customer
        ? {
            customer: {
              id: customer.id,
              name: customer.name,
              mobileNumber: customer.mobileNumber,
            },
          }
        : {}),
      placedByUserId: actor.sub,
      receivedByUserId: actor.sub,
      idempotencyKey: dto.idempotencyKey,
    });
  }

  async updateOrder(actor: AuthUser, orderId: string, dto: CreateOrderDto) {
    const restaurantId = this.requireRestaurant(actor);

    const oldOrder = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: {
        lines: { include: { addons: true } },
        inventoryMovements: {
          where: { kind: InventoryMovementKind.ORDER_USE },
        },
        customer: true,
      },
    });

    if (!oldOrder) {
      throw new NotFoundException('Order not found.');
    }
    if (oldOrder.status === OrderStatus.VOIDED) {
      throw new BadRequestException('Cannot update a voided order.');
    }
    if (oldOrder.status === OrderStatus.CLEARED) {
      throw new BadRequestException('Cannot update a cleared order.');
    }
    if (oldOrder.paymentStatus !== OrderPaymentStatus.PENDING) {
      // A retried pay (e.g. the first response was lost on a bad network)
      // carries the same idempotency key: return the committed result.
      const replayKey = dto.idempotencyKey?.trim();
      if (replayKey && oldOrder.idempotencyKey === replayKey) {
        const existing = await this.prisma.order.findUnique({
          where: { id: orderId },
          include: this.orderWriteInclude,
        });
        return { order: existing, warnings: [] };
      }
      throw new BadRequestException(
        'Only pending draft orders can be updated.',
      );
    }

    if (!actor.registerId) {
      throw new BadRequestException('Cashier has not selected a register.');
    }
    const openAccount = await this.prisma.registerAccount.findFirst({
      where: { registerId: actor.registerId, closedAt: null },
      select: { id: true },
    });
    if (!openAccount) {
      throw new BadRequestException('No open account for this register.');
    }

    const placedByUserId = dto.placedByUserId || actor.sub;
    const receivedByUserId = dto.receivedByUserId || actor.sub;
    const waiterUserId = dto.waiterUserId || null;
    const tableId = dto.tableId || null;

    let deliveryCustomerName = dto.customerName;
    let deliveryCustomerMobile = dto.customerMobile;
    const deliveryAddress = dto.deliveryAddress;
    let customerForLoyalty: {
      id: string;
      loyaltyPoints: Prisma.Decimal;
    } | null = null;

    if (dto.customer) {
      deliveryCustomerName = dto.customer.name;
      deliveryCustomerMobile = dto.customer.mobileNumber;
      customerForLoyalty = await this.prisma.customer.findFirst({
        where: { id: dto.customer.id, restaurantId },
        select: { id: true, loyaltyPoints: true },
      });
      if (!customerForLoyalty) {
        throw new BadRequestException(
          'Customer provided for loyalty was not found.',
        );
      }
    }

    const pointsUsed = new Prisma.Decimal(dto.loyaltyPointsUsed || 0);
    let pointsEarned = new Prisma.Decimal(0);

    const totalAmountDecimal = new Prisma.Decimal(dto.totalAmount.toFixed(2));
    if (customerForLoyalty) {
      const restData = await this.prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: { loyaltyPercentage: true },
      });
      const percentage = restData?.loyaltyPercentage
        ? new Prisma.Decimal(restData.loyaltyPercentage.toString())
        : new Prisma.Decimal(0);
      pointsEarned = totalAmountDecimal.mul(percentage).div(100);
      pointsEarned = new Prisma.Decimal(pointsEarned.toFixed(2));
    }

    const consumption = await this.buildOrderConsumption(
      restaurantId,
      dto.items,
    );

    const warnings: string[] = [];
    const invIds = [...consumption.keys()];
    const invRows =
      invIds.length > 0
        ? await this.prisma.inventoryItem.findMany({
            where: { id: { in: invIds }, restaurantId },
            select: { id: true, currentStock: true, name: true },
          })
        : [];
    const invById = new Map(invRows.map((r) => [r.id, r]));

    for (const [inventoryItemId, need] of consumption) {
      const inv = invById.get(inventoryItemId);
      if (!inv) {
        throw new BadRequestException(
          `Inventory item missing for consumption: ${inventoryItemId}`,
        );
      }
      const after = new Prisma.Decimal(inv.currentStock.toString()).sub(need);
      if (after.lt(0)) {
        warnings.push(
          `Stock negative for "${inv.name}": after order ${after.toFixed(4)}.`,
        );
      }
    }

    const shouldOpenBill = this.shouldKeepBillOpen({
      saleType: dto.saleType,
      paymentStatus: dto.paymentStatus,
      hasTable: Boolean(tableId),
      actorRole: actor.role,
    });
    const shouldOccupyTable = this.shouldOccupyTable({
      saleType: dto.saleType,
      paymentStatus: dto.paymentStatus,
      hasTable: Boolean(tableId),
    });

    const kotPrintMap = new Map<string, Date>();
    for (const l of oldOrder.lines) {
      if (l.kotPrintedAt) {
        kotPrintMap.set(`${l.menuItemId}-${l.variantId || ''}`, l.kotPrintedAt);
      }
    }

    // Deferred writes, executed inside one interactive transaction below so a
    // failure at any step (including a dropped connection) rolls back all.
    const ops: Array<(tx: Prisma.TransactionClient) => Promise<unknown>> = [];

    if (dto.publicOrderId) {
      ops.push((tx) =>
        tx.publicOrder.updateMany({
          where: { id: dto.publicOrderId, restaurantId },
          data: { status: 'ACCEPTED' },
        }),
      );
    }

    for (const m of oldOrder.inventoryMovements) {
      const restoreQty = new Prisma.Decimal(m.quantityDelta.toString()).mul(-1);
      ops.push((tx) =>
        tx.inventoryItem.update({
          where: { id: m.inventoryItemId },
          data: { currentStock: { increment: restoreQty } },
        }),
      );
    }
    ops.push((tx) =>
      tx.inventoryMovement.deleteMany({
        where: { orderId: orderId, kind: InventoryMovementKind.ORDER_USE },
      }),
    );

    const oldUsed = new Prisma.Decimal(oldOrder.loyaltyPointsUsed.toString());
    const oldEarned = new Prisma.Decimal(
      oldOrder.loyaltyPointsEarned.toString(),
    );
    const oldCustomerId = oldOrder.customerId;
    if (oldCustomerId && (oldUsed.gt(0) || oldEarned.gt(0))) {
      const net = oldUsed.sub(oldEarned);
      if (net.gt(0)) {
        ops.push((tx) =>
          tx.customer.update({
            where: { id: oldCustomerId },
            data: { loyaltyPoints: { increment: net } },
          }),
        );
      } else if (net.lt(0)) {
        ops.push((tx) =>
          tx.customer.update({
            where: { id: oldCustomerId },
            data: { loyaltyPoints: { decrement: net.mul(-1) } },
          }),
        );
      }
      ops.push((tx) =>
        tx.customerLoyaltyTransaction.deleteMany({
          where: { orderId: orderId },
        }),
      );
    }

    if (customerForLoyalty) {
      if (pointsUsed.gt(0)) {
        ops.push((tx) =>
          tx.customer.update({
            where: { id: customerForLoyalty.id },
            data: { loyaltyPoints: { decrement: pointsUsed } },
          }),
        );
        ops.push((tx) =>
          tx.customerLoyaltyTransaction.create({
            data: {
              customerId: customerForLoyalty.id,
              restaurantId,
              orderId: orderId,
              type: CustomerLoyaltyTxnType.REDEEM,
              pointsDelta: pointsUsed.mul(-1),
              description: `Redeemed on order update ${oldOrder.invoiceId}`,
            },
          }),
        );
      }
      if (pointsEarned.gt(0)) {
        ops.push((tx) =>
          tx.customer.update({
            where: { id: customerForLoyalty.id },
            data: { loyaltyPoints: { increment: pointsEarned } },
          }),
        );
        ops.push((tx) =>
          tx.customerLoyaltyTransaction.create({
            data: {
              customerId: customerForLoyalty.id,
              restaurantId,
              orderId: orderId,
              type: CustomerLoyaltyTxnType.EARN,
              pointsDelta: pointsEarned,
              description: `Earned on order update ${oldOrder.invoiceId}`,
            },
          }),
        );
      }
    }

    ops.push((tx) =>
      tx.order.update({
        where: { id: orderId },
        data: {
          status: shouldOpenBill ? OrderStatus.OPEN : OrderStatus.CLOSED,
          saleType: dto.saleType,
          paymentStatus: dto.paymentStatus,
          billTotal: new Prisma.Decimal(dto.billTotal.toFixed(2)),
          billDiscountType: dto.billDiscount?.type,
          billDiscountValue:
            dto.billDiscount !== undefined
              ? new Prisma.Decimal(dto.billDiscount.value.toFixed(2))
              : null,
          vatAmount: new Prisma.Decimal(dto.vatAmount.toFixed(2)),
          serviceChargePercent: new Prisma.Decimal(
            dto.serviceChargePercent.toFixed(2),
          ),
          serviceChargeType: dto.serviceChargeType ?? 'PERCENTAGE',
          serviceChargeValue: new Prisma.Decimal(
            (dto.serviceChargeValue ?? 0).toFixed(2),
          ),
          serviceChargeAmount: new Prisma.Decimal(
            (dto.serviceChargeAmount ?? 0).toFixed(2),
          ),
          totalAmount: totalAmountDecimal,
          returnedAmount: new Prisma.Decimal(
            (dto.returnedAmount ?? 0).toFixed(2),
          ),
          remarks: dto.remarks,
          registerId: actor.registerId,
          registerAccountId: openAccount.id,
          tableId,
          waiterUserId,
          placedByUserId,
          receivedByUserId,
          customerId: dto.customer?.id,
          customerName: deliveryCustomerName ?? dto.customer?.name ?? null,
          customerMobile:
            deliveryCustomerMobile ?? dto.customer?.mobileNumber ?? null,
          ...(deliveryAddress ? { deliveryAddress } : {}),
          loyaltyPointsUsed: pointsUsed,
          loyaltyPointsEarned: pointsEarned,
          lines: { deleteMany: {} },
          payments: { deleteMany: {} },
          extraCharges: { deleteMany: {} },
        },
      }),
    );

    ops.push((tx) =>
      tx.order.update({
        where: { id: orderId },
        data: {
          lines: {
            create: dto.items.map((line) => {
              const effectiveQty = Math.max(
                0,
                line.quantity - (line.returnedAmount ?? 0),
              );
              const prevKotPrintedAt = kotPrintMap.get(
                `${line.id}-${line.variantId || ''}`,
              );
              return {
                menuItemId: line.id,
                menuItemName: line.name,
                variantId: line.variantId,
                variantName: line.variantName,
                unitPrice: new Prisma.Decimal(line.price.toFixed(2)),
                quantity: new Prisma.Decimal(line.quantity),
                discount: new Prisma.Decimal(line.discount.toFixed(2)),
                netAmount: new Prisma.Decimal(line.netAmount.toFixed(2)),
                returnedAmount: new Prisma.Decimal(
                  (line.returnedAmount ?? 0).toString(),
                ),
                kotPrintedAt: prevKotPrintedAt || undefined,
                addons: {
                  create: (line.addons ?? []).map((a) => ({
                    addonId: a.addonId,
                    addonName: a.name,
                    addonPrice: new Prisma.Decimal(a.price.toFixed(2)),
                    quantity: new Prisma.Decimal(
                      (a.quantity ?? effectiveQty).toString(),
                    ),
                  })),
                },
              };
            }),
          },
          payments:
            dto.payments.length > 0
              ? {
                  create: dto.payments.map((p) => ({
                    method: p.method,
                    amount: new Prisma.Decimal(p.amount.toString()),
                    registerAccountId: openAccount.id,
                    // A POS save is a sale tender, even when the bill is older
                    // than this counter session. Credit settlement sets its
                    // own flag and is not rewritten here.
                    creditSettlement: false,
                  })),
                }
              : undefined,
          extraCharges: {
            create: dto.extraCharges.map((e) => ({
              reason: e.reason,
              amount: new Prisma.Decimal(e.amount.toFixed(2)),
            })),
          },
        },
      }),
    );

    for (const [inventoryItemId, need] of consumption) {
      ops.push((tx) =>
        tx.inventoryItem.update({
          where: { id: inventoryItemId },
          data: { currentStock: { decrement: need } },
        }),
      );
      ops.push((tx) =>
        tx.inventoryMovement.create({
          data: {
            restaurantId,
            inventoryItemId,
            quantityDelta: need.mul(-1),
            kind: InventoryMovementKind.ORDER_USE,
            description: 'used',
            orderId: orderId,
          },
        }),
      );
    }

    const oldTableId = oldOrder.tableId;
    if (oldTableId) {
      if (
        !shouldOccupyTable ||
        tableId !== oldTableId ||
        dto.saleType !== MenuType.DINEIN
      ) {
        ops.push((tx) => this.releaseTableForOrderOp(oldTableId, orderId, tx));
      }
    }

    const tableToLock =
      shouldOccupyTable &&
      tableId &&
      (tableId !== oldTableId || oldOrder.status !== OrderStatus.OPEN)
        ? tableId
        : null;
    const finalizing = dto.paymentStatus !== OrderPaymentStatus.PENDING;
    const finalizeKey = dto.idempotencyKey?.trim();

    try {
      await this.prisma.$transaction(
        async (tx) => {
          // Claim the order first. The row stays locked until commit, so a
          // concurrent retry waits and then fails here instead of applying
          // the stock/loyalty reversal a second time.
          const claimed = await tx.order.updateMany({
            where: {
              id: orderId,
              restaurantId,
              paymentStatus: OrderPaymentStatus.PENDING,
              status: { notIn: [OrderStatus.VOIDED, OrderStatus.CLEARED] },
              updatedAt: oldOrder.updatedAt,
            },
            data: {
              updatedAt: new Date(),
              ...(finalizing && finalizeKey
                ? { idempotencyKey: finalizeKey }
                : {}),
            },
          });
          if (claimed.count !== 1) {
            throw new ConflictException(
              'This order was changed by another request. Refresh and try again.',
            );
          }

          for (const op of ops) {
            await op(tx);
          }

          if (tableToLock) {
            const lock = await this.lockTableForOrderOp(
              tableToLock,
              orderId,
              tx,
            );
            if (lock.count !== 1) {
              throw new BadRequestException(
                'Table is currently occupied by another open bill.',
              );
            }
          }

          await tx.orderAuditEvent.create({
            data: {
              orderId: orderId,
              restaurantId,
              actorUserId: actor.sub,
              eventType: OrderAuditEventType.CLOSED,
              note: 'Order updated and finalized',
            },
          });
        },
        { maxWait: 10_000, timeout: 30_000 },
      );
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadRequestException(
        `Could not update this order. Nothing was saved. ${getPublicErrorMessage(err)}`,
      );
    }

    const updated = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: this.orderWriteInclude,
    });
    return { order: updated, warnings };
  }

  list(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.order.findMany({
      where: { restaurantId },
      include: this.orderInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  listWaiterPendingOrders(actor: AuthUser) {
    if (actor.role !== Role.WAITER) {
      throw new ForbiddenException(
        'Only waiters can list waiter pending orders.',
      );
    }
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.order.findMany({
      where: {
        restaurantId,
        orderType: OrderType.SALE,
        paymentStatus: OrderPaymentStatus.PENDING,
        status: OrderStatus.OPEN,
        OR: [{ waiterUserId: actor.sub }, { placedByUserId: actor.sub }],
      },
      include: this.orderInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  private mapSaleRow(s: OrderWithDetails) {
    const extraChargeAmount = s.extraCharges.reduce(
      (sum, e) => sum.add(new Prisma.Decimal(e.amount.toString())),
      new Prisma.Decimal(0),
    );
    const lineDiscounts = s.lines.reduce(
      (sum, line) => sum.add(new Prisma.Decimal(line.discount.toString())),
      new Prisma.Decimal(0),
    );

    let billDiscountAmount = new Prisma.Decimal(0);
    if (s.billDiscountType === 'PERCENTAGE' && s.billDiscountValue) {
      billDiscountAmount = new Prisma.Decimal(s.billTotal.toString())
        .mul(new Prisma.Decimal(s.billDiscountValue.toString()))
        .div(100);
    } else if (s.billDiscountType === 'AMOUNT' && s.billDiscountValue) {
      billDiscountAmount = new Prisma.Decimal(s.billDiscountValue.toString());
    }

    const discount = lineDiscounts.add(billDiscountAmount);
    return {
      id: s.id,
      invoiceId: s.invoiceId,
      invoiceDate: s.invoiceDate,
      type: s.saleType,
      totalAmount: s.billTotal,
      discount,
      vatAmount: s.vatAmount,
      serviceCharge: s.serviceChargeAmount,
      extraCharge: extraChargeAmount,
      netAmount: s.totalAmount,
      returnedAmount: s.returnedAmount,
      status: s.status,
      remarks: s.remarks,
      order: {
        lines: s.lines,
        payments: s.payments,
        extraCharges: s.extraCharges,
        placedBy: s.placedBy,
        receivedBy: s.receivedBy,
        waiter: s.waiter,
        customer: s.customer,
        register: s.register,
        table: s.table,
        paymentStatus: s.paymentStatus,
      },
    };
  }

  async listByAccountId(
    registerAccountId: string,
    restaurantId: string,
    pendingOnly = false,
  ) {
    const whereClause: Prisma.OrderWhereInput = {
      registerAccountId,
      restaurantId,
    };
    if (pendingOnly) {
      whereClause.paymentStatus = OrderPaymentStatus.PENDING;
      whereClause.status = {
        notIn: [OrderStatus.VOIDED, OrderStatus.CLEARED],
      };
    }
    const sales = await this.prisma.order.findMany({
      where: whereClause,
      include: this.orderInclude,
      orderBy: { createdAt: 'desc' },
    });
    return sales.map((s) => this.mapSaleRow(s));
  }

  async listPendingByRegisterId(registerId: string, restaurantId: string) {
    const sales = await this.prisma.order.findMany({
      where: {
        registerId,
        restaurantId,
        paymentStatus: OrderPaymentStatus.PENDING,
        status: { notIn: [OrderStatus.VOIDED, OrderStatus.CLEARED] },
        orderType: OrderType.SALE,
      },
      include: this.orderInclude,
      orderBy: { createdAt: 'desc' },
    });
    return sales.map((s) => this.mapSaleRow(s));
  }

  async getById(actor: AuthUser, orderId: string) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: this.orderInclude,
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    this.assertWaiterCanAccessOrder(actor, order);

    const menuItemIds = order.lines.map((l) => l.menuItemId);
    const menuItems = await this.prisma.menuItem.findMany({
      where: { id: { in: menuItemIds } },
      select: { id: true, sku: true },
    });
    const skuMap = new Map(menuItems.map((m) => [m.id, m.sku]));

    const mappedLines = order.lines.map((line) => {
      const { menuItemId, ...rest } = line;
      return {
        ...rest,
        menuItemSku: skuMap.get(menuItemId) || null,
      };
    });

    return {
      ...order,
      lines: mappedLines,
    };
  }

  async listSales(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const sales = await this.prisma.order.findMany({
      where: {
        restaurantId,
        orderType: OrderType.SALE,
        status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
      },
      include: this.orderInclude,
      orderBy: { invoiceDate: 'desc' },
    });

    return sales.map((s) => this.mapSaleRow(s));
  }

  async todayPaymentSummary(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);

    const registerFilter = actor.registerId
      ? { registerId: actor.registerId }
      : {};

    const [closedOrders, voidedOrders, creditSettlementPayments] =
      await Promise.all([
        this.prisma.order.findMany({
          where: {
            restaurantId,
            orderType: OrderType.SALE,
            status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
            invoiceDate: { gte: start, lt: end },
            ...registerFilter,
          },
          select: {
            totalAmount: true,
            returnedAmount: true,
            paymentStatus: true,
            payments: { select: { method: true, amount: true } },
          },
        }),
        this.prisma.order.findMany({
          where: {
            restaurantId,
            orderType: OrderType.SALE,
            status: OrderStatus.VOIDED,
            invoiceDate: { gte: start, lt: end },
            ...registerFilter,
          },
          select: {
            totalAmount: true,
          },
        }),
        this.prisma.orderPayment.findMany({
          where: {
            createdAt: { gte: start, lt: end },
            order: {
              restaurantId,
              invoiceDate: { lt: start },
              status: { not: OrderStatus.VOIDED },
              ...registerFilter,
            },
          },
          select: { method: true, amount: true },
        }),
      ]);

    let cashPayment = new Prisma.Decimal(0);
    let cardPayment = new Prisma.Decimal(0);
    let bankTransfer = new Prisma.Decimal(0);
    let paymentReceived = new Prisma.Decimal(0);
    let totalRefunds = new Prisma.Decimal(0);
    let totalVoided = new Prisma.Decimal(0);
    let creditSales = new Prisma.Decimal(0);
    let creditSettlement = new Prisma.Decimal(0);

    for (const order of closedOrders) {
      if (order.paymentStatus === OrderPaymentStatus.CREDIT) {
        creditSales = creditSales.add(new Prisma.Decimal(order.totalAmount));
      }

      for (const payment of order.payments) {
        const amount = new Prisma.Decimal(payment.amount);
        paymentReceived = paymentReceived.add(amount);
        if (payment.method === OrderPayMethod.CASH) {
          cashPayment = cashPayment.add(amount);
        } else if (payment.method === OrderPayMethod.CARD) {
          cardPayment = cardPayment.add(amount);
        } else if (payment.method === OrderPayMethod.BANK) {
          bankTransfer = bankTransfer.add(amount);
        }
      }

      totalRefunds = totalRefunds.add(new Prisma.Decimal(order.returnedAmount));
    }

    for (const order of voidedOrders) {
      totalVoided = totalVoided.add(new Prisma.Decimal(order.totalAmount));
    }

    for (const payment of creditSettlementPayments) {
      const amount = new Prisma.Decimal(payment.amount.toString());
      creditSettlement = creditSettlement.add(amount);
    }

    const netPaymentReceived = paymentReceived.sub(totalRefunds);

    return {
      date: start.toISOString().slice(0, 10),
      registerId: actor.registerId ?? null,
      paymentReceived: this.decimalToNumber(netPaymentReceived),
      totalRefunds: this.decimalToNumber(totalRefunds),
      totalVoided: this.decimalToNumber(totalVoided),
      cashPayment: this.decimalToNumber(cashPayment),
      cardPayment: this.decimalToNumber(cardPayment),
      bankTransfer: this.decimalToNumber(bankTransfer),
      creditSales: this.decimalToNumber(creditSales),
      creditSettlement: this.decimalToNumber(creditSettlement),
    };
  }

  async voidOrder(actor: AuthUser, orderId: string) {
    const restaurantId = this.requireRestaurant(actor);

    const existing = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: {
        inventoryMovements: {
          where: { kind: InventoryMovementKind.ORDER_USE },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Order not found.');
    }
    if (existing.status === OrderStatus.VOIDED) {
      throw new BadRequestException('Order is already voided.');
    }
    if (existing.status === OrderStatus.CLEARED) {
      throw new BadRequestException('Cannot void a cleared order.');
    }

    let customer: { id: string; loyaltyPoints: Prisma.Decimal } | null = null;
    if (existing.customerId) {
      customer = await this.prisma.customer.findFirst({
        where: { id: existing.customerId, restaurantId },
        select: { id: true, loyaltyPoints: true },
      });
    }

    const voidOps: Prisma.PrismaPromise<unknown>[] = [];
    for (const m of existing.inventoryMovements) {
      const restoreQty = new Prisma.Decimal(m.quantityDelta.toString()).mul(-1);

      voidOps.push(
        this.prisma.inventoryItem.update({
          where: { id: m.inventoryItemId },
          data: {
            currentStock: { increment: restoreQty },
          },
        }),
      );
      voidOps.push(
        this.prisma.inventoryMovement.create({
          data: {
            restaurantId,
            inventoryItemId: m.inventoryItemId,
            quantityDelta: restoreQty,
            kind: InventoryMovementKind.VOID_RESTORE,
            description: 'void restore',
            orderId,
          },
        }),
      );
    }
    const used = new Prisma.Decimal(existing.loyaltyPointsUsed.toString());
    const earned = new Prisma.Decimal(existing.loyaltyPointsEarned.toString());
    if (customer && (used.gt(0) || earned.gt(0))) {
      const net = used.sub(earned);
      if (net.gt(0)) {
        voidOps.push(
          this.prisma.customer.update({
            where: { id: customer.id },
            data: { loyaltyPoints: { increment: net } },
          }),
        );
      } else if (net.lt(0)) {
        voidOps.push(
          this.prisma.customer.update({
            where: { id: customer.id },
            data: { loyaltyPoints: { decrement: net.mul(-1) } },
          }),
        );
      }
      voidOps.push(
        this.prisma.customerLoyaltyTransaction.create({
          data: {
            customerId: customer.id,
            restaurantId,
            orderId,
            type: CustomerLoyaltyTxnType.VOID_RESTORE,
            pointsDelta: net,
            description: `Loyalty adjustment due to voided order ${existing.invoiceId}`,
          },
        }),
      );
    }
    voidOps.push(
      this.prisma.orderPayment.deleteMany({
        where: { orderId },
      }),
    );
    voidOps.push(
      this.prisma.orderRefund.deleteMany({
        where: { orderId },
      }),
    );
    const orderUpdateIndex = voidOps.length;
    voidOps.push(
      this.prisma.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.VOIDED,
          paymentStatus: OrderPaymentStatus.PENDING,
          returnedAmount: new Prisma.Decimal(0),
        },
        include: this.orderInclude,
      }),
    );
    if (existing.tableId) {
      voidOps.push(this.releaseTableForOrderOp(existing.tableId, orderId));
    }
    voidOps.push(
      this.createAuditEventOp(
        orderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.VOIDED,
      ),
    );

    const results = await this.prisma.$transaction(voidOps);
    return results[orderUpdateIndex] as Awaited<
      ReturnType<typeof this.prisma.order.update>
    >;
  }

  async markWaste(actor: AuthUser, orderId: string, reason: string) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: { payments: true },
    });
    if (!existing) {
      throw new NotFoundException('Order not found.');
    }
    if (existing.status === OrderStatus.VOIDED) {
      throw new BadRequestException('Cannot mark a voided order as waste.');
    }
    if (existing.status === OrderStatus.CLEARED) {
      throw new BadRequestException('Cannot mark a cleared order as waste.');
    }
    if (existing.orderType === OrderType.WASTE) {
      throw new BadRequestException('Order is already marked as waste.');
    }

    const paidAmount = existing.payments.reduce(
      (sum, p) => sum.add(new Prisma.Decimal(p.amount.toString())),
      new Prisma.Decimal(0),
    );
    if (
      paidAmount.gt(0) ||
      existing.paymentStatus === OrderPaymentStatus.PAID
    ) {
      throw new BadRequestException(
        'Paid orders cannot be marked as waste. Void/refund it first.',
      );
    }

    const ops: Prisma.PrismaPromise<unknown>[] = [];
    ops.push(
      this.prisma.order.update({
        where: { id: orderId },
        data: {
          orderType: OrderType.WASTE,
          wasteReason: reason.trim(),
          wastedAt: new Date(),
          wastedByUserId: actor.sub,
          paymentStatus: OrderPaymentStatus.PENDING,
        },
        include: this.orderInclude,
      }),
    );
    if (existing.tableId) {
      ops.push(this.releaseTableForOrderOp(existing.tableId, orderId));
    }
    ops.push(
      this.createAuditEventOp(
        orderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.VOIDED,
        reason.trim(),
      ),
    );
    const results = await this.prisma.$transaction(ops);
    return results[results.length - 1] as Awaited<
      ReturnType<typeof this.prisma.order.update>
    >;
  }

  /**
   * Record partial or full settlement against a credit invoice.
   * Outstanding = totalAmount - returnedAmount - sum(payments).
   */
  async settleCredit(
    actor: AuthUser,
    orderId: string,
    dto: CreditSettlementDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);

    const order = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: { payments: true, customer: true },
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    if (order.status === OrderStatus.VOIDED) {
      throw new BadRequestException('Cannot settle a voided order.');
    }
    if (order.status === OrderStatus.CLEARED) {
      throw new BadRequestException('Cannot settle a cleared order.');
    }
    if (order.orderType !== OrderType.SALE) {
      throw new BadRequestException('Only sale orders can be credit-settled.');
    }
    if (!order.customerId) {
      throw new BadRequestException(
        'Order has no linked customer; credit settlement requires a customer.',
      );
    }

    const outstanding = this.orderCreditOutstanding(order);
    if (outstanding.lte(0)) {
      throw new BadRequestException(
        'This invoice has no outstanding credit balance.',
      );
    }

    const payAmount = new Prisma.Decimal(dto.amount.toFixed(2));
    if (payAmount.lte(0)) {
      throw new BadRequestException('Amount must be greater than zero.');
    }
    if (payAmount.gt(outstanding)) {
      throw new BadRequestException(
        `Amount exceeds outstanding balance (${this.decimalToNumber(outstanding)}).`,
      );
    }

    const newOutstanding = outstanding.sub(payAmount);
    const newPaymentStatus = newOutstanding.lte(0)
      ? OrderPaymentStatus.PAID
      : OrderPaymentStatus.CREDIT;

    let activeRegisterAccountId: string | undefined;
    if (actor.registerId) {
      const activeAccount = await this.prisma.registerAccount.findFirst({
        where: { registerId: actor.registerId, closedAt: null },
      });
      activeRegisterAccountId = activeAccount?.id;
    }

    const settleOps: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.orderPayment.create({
        data: {
          orderId,
          method: dto.method,
          amount: payAmount,
          registerAccountId: activeRegisterAccountId,
          creditSettlement: true,
        },
      }),
      this.prisma.order.update({
        where: { id: orderId },
        data: {
          paymentStatus: newPaymentStatus,
          status:
            order.status === OrderStatus.OPEN &&
            newPaymentStatus === OrderPaymentStatus.PAID
              ? OrderStatus.CLOSED
              : undefined,
          closedAt:
            order.status === OrderStatus.OPEN &&
            newPaymentStatus === OrderPaymentStatus.PAID
              ? new Date()
              : undefined,
          closedByUserId:
            order.status === OrderStatus.OPEN &&
            newPaymentStatus === OrderPaymentStatus.PAID
              ? actor.sub
              : undefined,
        },
      }),
    ];
    settleOps.push(
      this.createAuditEventOp(
        orderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.CREDIT_SETTLED,
        undefined,
        { amount: Number(payAmount.toFixed(2)) },
      ),
    );
    if (
      order.status === OrderStatus.OPEN &&
      newPaymentStatus === OrderPaymentStatus.PAID &&
      order.tableId
    ) {
      settleOps.push(this.releaseTableForOrderOp(order.tableId, orderId));
      settleOps.push(
        this.createAuditEventOp(
          orderId,
          restaurantId,
          actor.sub,
          OrderAuditEventType.CLOSED,
          'Closed automatically after full settlement',
        ),
      );
    }
    await this.prisma.$transaction(settleOps);

    return this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: this.orderInclude,
    });
  }

  /**
   * Record partial or full settlement against multiple credit invoices simultaneously.
   */
  async bulkSettleCredit(actor: AuthUser, dto: BulkCreditSettlementDto) {
    const restaurantId = this.requireRestaurant(actor);

    const orderIds = dto.settlements.map((s) => s.orderId);
    const orders = await this.prisma.order.findMany({
      where: { id: { in: orderIds }, restaurantId },
      include: { payments: true, customer: true },
    });

    const orderMap = new Map(orders.map((o) => [o.id, o]));
    const settleOps: Prisma.PrismaPromise<unknown>[] = [];

    let activeRegisterAccountId: string | undefined;
    if (actor.registerId) {
      const activeAccount = await this.prisma.registerAccount.findFirst({
        where: { registerId: actor.registerId, closedAt: null },
      });
      activeRegisterAccountId = activeAccount?.id;
    }

    for (const item of dto.settlements) {
      const order = orderMap.get(item.orderId);
      if (!order) {
        throw new NotFoundException(`Order not found: ${item.orderId}`);
      }
      if (order.status === OrderStatus.VOIDED) {
        throw new BadRequestException(
          `Cannot settle a voided order: ${item.orderId}`,
        );
      }
      if (order.status === OrderStatus.CLEARED) {
        throw new BadRequestException(
          `Cannot settle a cleared order: ${item.orderId}`,
        );
      }
      if (order.orderType !== OrderType.SALE) {
        throw new BadRequestException(
          `Only sale orders can be credit-settled: ${item.orderId}`,
        );
      }
      if (!order.customerId) {
        throw new BadRequestException(
          `Order has no linked customer: ${item.orderId}`,
        );
      }

      const outstanding = this.orderCreditOutstanding(order);
      if (outstanding.lte(0)) {
        throw new BadRequestException(
          `Invoice has no outstanding credit balance: ${item.orderId}`,
        );
      }

      const payAmount = new Prisma.Decimal(item.amount.toFixed(2));
      if (payAmount.lte(0)) {
        throw new BadRequestException(
          `Amount must be greater than zero for order: ${item.orderId}`,
        );
      }
      if (payAmount.gt(outstanding)) {
        throw new BadRequestException(
          `Amount exceeds outstanding balance for order: ${item.orderId}`,
        );
      }

      const newOutstanding = outstanding.sub(payAmount);
      const newPaymentStatus = newOutstanding.lte(0)
        ? OrderPaymentStatus.PAID
        : OrderPaymentStatus.CREDIT;

      settleOps.push(
        this.prisma.orderPayment.create({
          data: {
            orderId: item.orderId,
            method: dto.method,
            amount: payAmount,
            registerAccountId: activeRegisterAccountId,
            creditSettlement: true,
          },
        }),
      );
      settleOps.push(
        this.prisma.order.update({
          where: { id: item.orderId },
          data: {
            paymentStatus: newPaymentStatus,
            status:
              order.status === OrderStatus.OPEN &&
              newPaymentStatus === OrderPaymentStatus.PAID
                ? OrderStatus.CLOSED
                : undefined,
            closedAt:
              order.status === OrderStatus.OPEN &&
              newPaymentStatus === OrderPaymentStatus.PAID
                ? new Date()
                : undefined,
            closedByUserId:
              order.status === OrderStatus.OPEN &&
              newPaymentStatus === OrderPaymentStatus.PAID
                ? actor.sub
                : undefined,
          },
        }),
      );
      settleOps.push(
        this.createAuditEventOp(
          item.orderId,
          restaurantId,
          actor.sub,
          OrderAuditEventType.CREDIT_SETTLED,
          undefined,
          { amount: Number(payAmount.toFixed(2)) },
        ),
      );

      if (
        order.status === OrderStatus.OPEN &&
        newPaymentStatus === OrderPaymentStatus.PAID &&
        order.tableId
      ) {
        settleOps.push(
          this.releaseTableForOrderOp(order.tableId, item.orderId),
        );
        settleOps.push(
          this.createAuditEventOp(
            item.orderId,
            restaurantId,
            actor.sub,
            OrderAuditEventType.CLOSED,
            'Closed automatically after full settlement',
          ),
        );
      }
    }

    await this.prisma.$transaction(settleOps);
  }

  /**
   * Refund one or more order lines.
   * - Increments OrderLine.returnedAmount (quantity-based)
   * - Increments Order.returnedAmount (currency-based refund)
   */
  async refundOrder(actor: AuthUser, orderId: string, dto: RefundOrderDto) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: { lines: true, payments: true },
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    if (order.status === OrderStatus.VOIDED) {
      throw new BadRequestException('Cannot refund a voided order.');
    }
    if (order.status === OrderStatus.CLEARED) {
      throw new BadRequestException('Cannot refund a cleared order.');
    }
    if (order.orderType !== OrderType.SALE) {
      throw new BadRequestException('Only sale orders can be refunded.');
    }

    const lineById = new Map(order.lines.map((line) => [line.id, line]));
    const lineQtyUpdates = new Map<string, Prisma.Decimal>();
    let totalRefund = new Prisma.Decimal(0);

    for (const item of dto.items) {
      const line = lineById.get(item.orderLineId);
      if (!line) {
        throw new BadRequestException(
          `Order line not found on this order: ${item.orderLineId}`,
        );
      }

      const returnQty = new Prisma.Decimal(item.returnQty.toString());
      if (returnQty.lte(0)) {
        throw new BadRequestException(
          'Return quantity must be greater than zero.',
        );
      }

      const alreadyReturned = new Prisma.Decimal(
        line.returnedAmount.toString(),
      );
      const previousPending =
        lineQtyUpdates.get(line.id) ?? new Prisma.Decimal(0);
      const effectiveAlreadyReturned = alreadyReturned.add(previousPending);
      const lineQty = new Prisma.Decimal(line.quantity.toString());
      const availableQty = lineQty.sub(effectiveAlreadyReturned);

      if (returnQty.gt(availableQty)) {
        throw new BadRequestException(
          `Return quantity exceeds available quantity for "${line.menuItemName}".`,
        );
      }

      const unitPrice = new Prisma.Decimal(line.unitPrice.toString());
      const computedReturnAmount = new Prisma.Decimal(
        returnQty.mul(unitPrice).toFixed(2),
      );
      const requestedReturnAmount =
        item.returnAmount !== undefined
          ? new Prisma.Decimal(item.returnAmount.toFixed(2))
          : computedReturnAmount;

      if (!requestedReturnAmount.eq(computedReturnAmount)) {
        throw new BadRequestException(
          `Return amount mismatch for "${line.menuItemName}". Expected ${this.decimalToNumber(computedReturnAmount)}.`,
        );
      }

      const lineRefundAmount =
        item.refundAmount !== undefined
          ? new Prisma.Decimal(item.refundAmount.toFixed(2))
          : requestedReturnAmount;

      if (lineRefundAmount.lt(0)) {
        throw new BadRequestException('Refund amount cannot be negative.');
      }
      if (lineRefundAmount.gt(requestedReturnAmount)) {
        throw new BadRequestException(
          `Refund amount cannot exceed return amount for "${line.menuItemName}".`,
        );
      }

      lineQtyUpdates.set(line.id, previousPending.add(returnQty));
      totalRefund = totalRefund.add(lineRefundAmount);
    }

    if (totalRefund.lte(0)) {
      throw new BadRequestException(
        'Total refund amount must be greater than zero.',
      );
    }

    const paidTotal = this.orderPaidTotal(order.payments);
    const refundedTotal = new Prisma.Decimal(order.returnedAmount.toString());
    const refundableBalance = paidTotal.sub(refundedTotal);

    if (totalRefund.gt(refundableBalance)) {
      throw new BadRequestException(
        `Refund exceeds refundable balance (${this.decimalToNumber(refundableBalance)}).`,
      );
    }

    const refundRegister = await this.resolveRefundRegisterAccount(
      restaurantId,
      order.registerId,
      actor.registerId,
    );

    const refundMethods = dto.refunds?.length
      ? dto.refunds
      : [
          {
            method: OrderPayMethod.CASH,
            amount: this.decimalToNumber(totalRefund),
          },
        ];

    const providedRefundSum = refundMethods.reduce(
      (sum, r) => sum + r.amount,
      0,
    );
    if (
      Math.abs(providedRefundSum - this.decimalToNumber(totalRefund)) > 0.01
    ) {
      throw new BadRequestException(
        'Refund methods total must equal the total refund amount.',
      );
    }

    const cashRefund = refundMethods.reduce((sum, rm) => {
      if (rm.method !== OrderPayMethod.CASH || rm.amount <= 0) {
        return sum;
      }
      return sum.add(new Prisma.Decimal(rm.amount.toFixed(2)));
    }, new Prisma.Decimal(0));

    const refundOps: Prisma.PrismaPromise<unknown>[] = [];
    for (const [orderLineId, qtyDelta] of lineQtyUpdates) {
      refundOps.push(
        this.prisma.orderLine.update({
          where: { id: orderLineId },
          data: { returnedAmount: { increment: qtyDelta } },
        }),
      );
    }
    refundOps.push(
      this.prisma.order.update({
        where: { id: orderId },
        data: { returnedAmount: { increment: totalRefund } },
      }),
    );
    for (const rm of refundMethods) {
      if (rm.amount > 0) {
        refundOps.push(
          this.prisma.orderRefund.create({
            data: {
              orderId,
              registerAccountId: refundRegister?.id,
              method: rm.method,
              amount: rm.amount,
            },
          }),
        );
      }
    }
    if (refundRegister && !refundRegister.isOpen && cashRefund.gt(0)) {
      refundOps.push(
        this.prisma.registerAccount.update({
          where: { id: refundRegister.id },
          data: {
            closingBalance: { decrement: cashRefund },
            closingBalanceOnHand: { decrement: cashRefund },
          },
        }),
      );
    }
    refundOps.push(
      this.createAuditEventOp(
        orderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.REFUNDED,
        undefined,
        { amount: Number(totalRefund.toFixed(2)) },
      ),
    );

    await this.prisma.$transaction(refundOps);

    return this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: this.orderInclude,
    });
  }

  async closeOrder(actor: AuthUser, orderId: string, dto: CloseOrderDto) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        orderType: true,
        tableId: true,
      },
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    if (order.status === OrderStatus.VOIDED) {
      throw new BadRequestException('Cannot close a voided order.');
    }
    if (order.status === OrderStatus.CLEARED) {
      throw new BadRequestException('Cannot close a cleared order.');
    }
    if (order.status === OrderStatus.CLOSED) {
      throw new BadRequestException('Order is already closed.');
    }
    if (!dto.force && order.paymentStatus !== OrderPaymentStatus.PAID) {
      throw new BadRequestException(
        'Order can be closed only when fully paid (or use force=true).',
      );
    }

    const ops: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.CLOSED,
          closedAt: new Date(),
          closedByUserId: actor.sub,
        },
        include: this.orderInclude,
      }),
      this.createAuditEventOp(
        orderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.CLOSED,
        dto.force ? 'Closed with force override' : 'Closed after payment',
      ),
    ];
    if (order.tableId) {
      ops.push(this.releaseTableForOrderOp(order.tableId, orderId));
    }
    const results = await this.prisma.$transaction(ops);
    return results[0];
  }

  async moveTable(actor: AuthUser, orderId: string, dto: MoveTableDto) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      select: { id: true, tableId: true, status: true, saleType: true },
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    if (
      order.saleType !== MenuType.DINEIN ||
      order.status !== OrderStatus.OPEN
    ) {
      throw new BadRequestException('Only open dine-in bills can move tables.');
    }
    if (!order.tableId) {
      throw new BadRequestException('Order has no table assigned.');
    }
    if (order.tableId === dto.tableId) {
      return this.prisma.order.findFirst({
        where: { id: orderId, restaurantId },
        include: this.orderInclude,
      });
    }
    const target = await this.prisma.diningTable.findFirst({
      where: { id: dto.tableId, restaurantId, isActive: true },
      select: { id: true },
    });
    if (!target) {
      throw new BadRequestException('Destination table is invalid.');
    }

    const lock = await this.lockTableForOrderOp(dto.tableId, orderId);
    if (lock.count !== 1) {
      throw new BadRequestException('Destination table is already occupied.');
    }
    const results = await this.prisma.$transaction([
      this.prisma.order.update({
        where: { id: orderId },
        data: { tableId: dto.tableId },
        include: this.orderInclude,
      }),
      this.releaseTableForOrderOp(order.tableId, orderId),
      this.createAuditEventOp(
        orderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.TABLE_MOVED,
        undefined,
        { fromTableId: order.tableId, toTableId: dto.tableId },
      ),
    ]);
    return results[0];
  }

  async mergeOrders(
    actor: AuthUser,
    sourceOrderId: string,
    dto: MergeOrdersDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    if (sourceOrderId === dto.targetOrderId) {
      throw new BadRequestException('Source and target orders cannot be same.');
    }
    const [source, target] = await Promise.all([
      this.prisma.order.findFirst({
        where: { id: sourceOrderId, restaurantId },
        include: {
          lines: { include: { addons: true } },
          payments: true,
          extraCharges: true,
        },
      }),
      this.prisma.order.findFirst({
        where: { id: dto.targetOrderId, restaurantId },
        select: { id: true, status: true, saleType: true, tableId: true },
      }),
    ]);
    if (!source || !target) {
      throw new NotFoundException('Source or target order not found.');
    }
    if (
      source.status !== OrderStatus.OPEN ||
      target.status !== OrderStatus.OPEN ||
      source.saleType !== MenuType.DINEIN ||
      target.saleType !== MenuType.DINEIN
    ) {
      throw new BadRequestException('Only open dine-in bills can be merged.');
    }

    const sourceTotal = source.lines.reduce(
      (sum, l) => sum.add(new Prisma.Decimal(l.netAmount.toString())),
      new Prisma.Decimal(0),
    );
    const sourceBillTotal = new Prisma.Decimal(source.billTotal.toString());
    const sourceVat = new Prisma.Decimal(source.vatAmount.toString());
    const sourceReturned = new Prisma.Decimal(source.returnedAmount.toString());

    await this.prisma.$transaction([
      this.prisma.orderLine.updateMany({
        where: { orderId: sourceOrderId },
        data: { orderId: target.id },
      }),
      this.prisma.orderPayment.updateMany({
        where: { orderId: sourceOrderId },
        data: { orderId: target.id },
      }),
      this.prisma.orderExtraCharge.updateMany({
        where: { orderId: sourceOrderId },
        data: { orderId: target.id },
      }),
      this.prisma.order.update({
        where: { id: target.id },
        data: {
          totalAmount: { increment: sourceTotal },
          billTotal: { increment: sourceBillTotal },
          vatAmount: { increment: sourceVat },
          returnedAmount: { increment: sourceReturned },
        },
      }),
      this.prisma.order.update({
        where: { id: sourceOrderId },
        data: {
          status: OrderStatus.CLOSED,
          closedAt: new Date(),
          closedByUserId: actor.sub,
          remarks: source.remarks
            ? `${source.remarks} [merged into ${target.id}]`
            : `Merged into ${target.id}`,
        },
      }),
      this.createAuditEventOp(
        sourceOrderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.TABLE_MERGED,
        'Merged source bill into target',
        { targetOrderId: target.id },
      ),
      this.createAuditEventOp(
        target.id,
        restaurantId,
        actor.sub,
        OrderAuditEventType.TABLE_MERGED,
        'Merged another bill into this target',
        { sourceOrderId },
      ),
      ...(source.tableId
        ? [this.releaseTableForOrderOp(source.tableId, sourceOrderId)]
        : []),
    ]);

    return this.prisma.order.findFirst({
      where: { id: target.id, restaurantId },
      include: this.orderInclude,
    });
  }

  async splitOrder(actor: AuthUser, orderId: string, dto: SplitOrderDto) {
    const restaurantId = this.requireRestaurant(actor);
    const source = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      include: { lines: { include: { addons: true } } },
    });
    if (!source) {
      throw new NotFoundException('Order not found.');
    }
    if (source.status !== OrderStatus.OPEN) {
      throw new BadRequestException('Only open bills can be split.');
    }
    const lineSet = new Set(dto.orderLineIds);
    const splitLines = source.lines.filter((l) => lineSet.has(l.id));
    if (splitLines.length === 0) {
      throw new BadRequestException('No valid lines found to split.');
    }
    if (splitLines.length === source.lines.length) {
      throw new BadRequestException(
        'Cannot split all lines. Use move table instead.',
      );
    }

    const newTableId = dto.tableId ?? source.tableId ?? undefined;
    if (dto.tableId) {
      const lock = await this.lockTableForOrderOp(dto.tableId, 'LOCK_TEMP');
      if (lock.count !== 1) {
        throw new BadRequestException('Destination table is already occupied.');
      }
      await this.releaseTableForOrderOp(dto.tableId, 'LOCK_TEMP');
    }

    const splitTotal = splitLines.reduce(
      (sum, l) => sum.add(new Prisma.Decimal(l.netAmount.toString())),
      new Prisma.Decimal(0),
    );

    const seq = await this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { invoiceSequence: { increment: 1 } },
      select: { invoiceSequence: true },
    });

    const newOrder = await this.prisma.order.create({
      data: {
        invoiceId: this.formatInvoiceId(Number(seq.invoiceSequence)),
        invoiceDate: new Date(),
        restaurantId,
        status: OrderStatus.OPEN,
        orderType: OrderType.SALE,
        saleType: source.saleType,
        paymentStatus: OrderPaymentStatus.PENDING,
        billTotal: splitTotal,
        vatAmount: new Prisma.Decimal(0),
        serviceChargePercent: source.serviceChargePercent,
        totalAmount: splitTotal,
        remarks: `Split from ${source.invoiceId}`,
        registerId: source.registerId,
        registerAccountId: source.registerAccountId,
        tableId: newTableId,
        waiterUserId: source.waiterUserId,
        placedByUserId: source.placedByUserId,
        receivedByUserId: source.receivedByUserId,
        lines: {
          create: splitLines.map((line) => ({
            menuItemId: line.menuItemId,
            menuItemName: line.menuItemName,
            variantId: line.variantId,
            variantName: line.variantName,
            unitPrice: line.unitPrice,
            quantity: line.quantity,
            discount: line.discount,
            netAmount: line.netAmount,
            returnedAmount: line.returnedAmount,
            addons: {
              create: line.addons.map((a) => ({
                addonId: a.addonId,
                addonName: a.addonName,
                addonPrice: a.addonPrice,
                quantity: a.quantity,
              })),
            },
          })),
        },
      },
      include: this.orderInclude,
    });

    const lockOps: Prisma.PrismaPromise<unknown>[] = [];
    if (newTableId) {
      lockOps.push(this.lockTableForOrderOp(newTableId, newOrder.id));
    }
    lockOps.push(
      this.prisma.orderLine.deleteMany({
        where: { id: { in: splitLines.map((l) => l.id) } },
      }),
    );
    lockOps.push(
      this.prisma.order.update({
        where: { id: source.id },
        data: {
          totalAmount: { decrement: splitTotal },
          billTotal: { decrement: splitTotal },
        },
      }),
    );
    lockOps.push(
      this.createAuditEventOp(
        source.id,
        restaurantId,
        actor.sub,
        OrderAuditEventType.SPLIT,
        undefined,
        { newOrderId: newOrder.id, lineCount: splitLines.length },
      ),
    );
    lockOps.push(
      this.createAuditEventOp(
        newOrder.id,
        restaurantId,
        actor.sub,
        OrderAuditEventType.SPLIT,
        undefined,
        { sourceOrderId: source.id, lineCount: splitLines.length },
      ),
    );
    const splitResults = await this.prisma.$transaction(lockOps);
    if (newTableId) {
      const lock = splitResults[0] as { count?: number };
      if (lock.count !== undefined && lock.count !== 1) {
        await this.prisma.order.delete({ where: { id: newOrder.id } });
        throw new BadRequestException('Destination table is already occupied.');
      }
    }

    return newOrder;
  }

  async getTopSellingItems(actor: AuthUser, query: TopSellingItemsQueryDto) {
    const restaurantId = this.requireRestaurant(actor);

    const start = new Date(query.startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(query.endDate);
    end.setHours(23, 59, 59, 999);

    if (start > end) {
      throw new BadRequestException(
        'startDate must be before or equal to endDate.',
      );
    }

    const limit = query.limit ?? 10;

    const matchingOrders = await this.prisma.order.findMany({
      where: {
        restaurantId,
        orderType: OrderType.SALE,
        status: { not: OrderStatus.VOIDED },
        invoiceDate: { gte: start, lte: end },
      },
      select: { id: true },
    });

    const orderIds = matchingOrders.map((o) => o.id);
    if (orderIds.length === 0) {
      return [];
    }

    const grouped = await this.prisma.orderLine.groupBy({
      by: ['menuItemId', 'menuItemName'],
      where: { orderId: { in: orderIds } },
      _sum: { quantity: true, returnedAmount: true, netAmount: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: limit,
    });

    return grouped.map((row, index) => {
      const totalQty = new Prisma.Decimal((row._sum.quantity ?? 0).toString());
      const returned = new Prisma.Decimal(
        (row._sum.returnedAmount ?? 0).toString(),
      );
      const effectiveQty = totalQty.sub(returned);
      const revenue = new Prisma.Decimal((row._sum.netAmount ?? 0).toString());

      return {
        rank: index + 1,
        menuItemId: row.menuItemId,
        menuItemName: row.menuItemName,
        totalQuantitySold: this.decimalToNumber(
          effectiveQty.lt(0) ? new Prisma.Decimal(0) : effectiveQty,
        ),
        totalRevenue: this.decimalToNumber(revenue),
      };
    });
  }

  async markKotPrinted(
    actor: AuthUser,
    orderId: string,
    dto: MarkKotPrintedDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      select: { id: true, status: true },
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    if (order.status === OrderStatus.VOIDED) {
      throw new BadRequestException('Cannot print KOT for a voided order.');
    }
    if (order.status === OrderStatus.CLEARED) {
      throw new BadRequestException('Cannot print KOT for a cleared order.');
    }
    const where: Prisma.OrderLineWhereInput = {
      orderId,
      ...(dto.orderLineIds?.length ? { id: { in: dto.orderLineIds } } : {}),
    };
    await this.prisma.$transaction([
      this.prisma.orderLine.updateMany({
        where,
        data: { kotPrintedAt: new Date() },
      }),
      this.createAuditEventOp(
        orderId,
        restaurantId,
        actor.sub,
        OrderAuditEventType.KOT_PRINTED,
        undefined,
        { lineIds: dto.orderLineIds ?? null },
      ),
    ]);

    return this.prisma.orderLine.findMany({
      where,
      select: {
        id: true,
        menuItemName: true,
        variantName: true,
        quantity: true,
        kotPrintedAt: true,
      },
    });
  }

  /**
   * Prices a public (unauthenticated) order from the restaurant's own menu.
   * Names and prices sent by the customer's browser are ignored, so an edited
   * request can't lower a price or order another restaurant's items.
   * The total keeps the existing formula: unit × qty + Σ(addon × addon qty).
   */
  private async pricePublicOrderItems(
    restaurantId: string,
    items: CreatePublicOrderDto['items'],
  ) {
    const menuItemIds = [...new Set(items.map((item) => item.id))];
    const menuItems = await this.prisma.menuItem.findMany({
      where: {
        id: { in: menuItemIds },
        restaurantId,
        status: true,
        category: { status: true },
      },
      select: {
        id: true,
        name: true,
        cost: true,
        variants: {
          select: {
            id: true,
            variantId: true,
            variantPrice: true,
            status: true,
            variant: { select: { name: true } },
          },
        },
        addons: {
          select: {
            id: true,
            addonId: true,
            addonsPrice: true,
            addon: { select: { name: true } },
          },
        },
      },
    });
    const byId = new Map(menuItems.map((m) => [m.id, m]));

    let itemsTotal = new Prisma.Decimal(0);
    const lines = items.map((item) => {
      const menuItem = byId.get(item.id);
      if (!menuItem) {
        throw new BadRequestException(
          'One or more items are no longer available. Please refresh the menu.',
        );
      }

      // Inactive sizes are not sellable. The ordering site may send
      // MenuItemVariant.id or Variant.id; accept both.
      const activeVariants = menuItem.variants.filter(
        (variant) => variant.status !== false,
      );
      let unitPrice = menuItem.cost;
      let variantId: string | null = null;
      let variantName: string | null = null;
      if (item.variantId) {
        const variant = activeVariants.find(
          (v) => v.id === item.variantId || v.variantId === item.variantId,
        );
        if (!variant) {
          throw new BadRequestException(
            `The selected option for "${menuItem.name}" is no longer available.`,
          );
        }
        unitPrice = variant.variantPrice;
        variantId = item.variantId;
        variantName = variant.variant.name;
      } else if (activeVariants.length === 1) {
        const [only] = activeVariants;
        unitPrice = only.variantPrice;
        variantId = only.id;
        variantName = only.variant.name;
      } else if (activeVariants.length > 1) {
        throw new BadRequestException(
          `Please choose an option for "${menuItem.name}".`,
        );
      }

      const quantity = new Prisma.Decimal(item.quantity);
      itemsTotal = itemsTotal.add(unitPrice.mul(quantity));

      const addons = (item.addons ?? []).map((addon) => {
        const match = menuItem.addons.find(
          (a) => a.id === addon.addonId || a.addonId === addon.addonId,
        );
        if (!match) {
          throw new BadRequestException(
            `An add-on for "${menuItem.name}" is no longer available.`,
          );
        }
        const addonQty = new Prisma.Decimal(addon.quantity);
        itemsTotal = itemsTotal.add(match.addonsPrice.mul(addonQty));
        return {
          addonId: addon.addonId,
          addonName: match.addon.name,
          addonPrice: match.addonsPrice,
          quantity: addonQty,
        };
      });

      return {
        menuItemId: menuItem.id,
        menuItemName: menuItem.name,
        variantId,
        variantName,
        unitPrice,
        quantity,
        addons,
      };
    });

    return { lines, itemsTotal };
  }

  async createPublicOrder(dto: CreatePublicOrderDto) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: dto.restaurantId },
      select: {
        id: true,
        deliveryEnabled: true,
        deliveryZones: {
          select: {
            id: true,
            name: true,
            deliveryAmount: true,
            points: true,
          },
        },
      },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }

    if (
      dto.saleType !== MenuType.DINEIN &&
      dto.saleType !== MenuType.TAKE_AWAY &&
      dto.saleType !== MenuType.DELIVERY
    ) {
      throw new BadRequestException(
        'Public orders only support DINEIN, TAKE_AWAY, and DELIVERY.',
      );
    }

    if (!dto.customerName || !dto.customerMobile) {
      throw new BadRequestException(
        'Customer name and mobile number are required.',
      );
    }

    const { lines, itemsTotal } = await this.pricePublicOrderItems(
      restaurant.id,
      dto.items,
    );

    let deliveryAmount = 0;
    let deliveryZoneId: string | null = null;
    let deliveryLat: number | null = null;
    let deliveryLng: number | null = null;

    if (dto.saleType === MenuType.DELIVERY) {
      if (!restaurant.deliveryEnabled) {
        throw new BadRequestException(
          'Delivery is not available for this restaurant.',
        );
      }
      if (!dto.deliveryAddress?.trim()) {
        throw new BadRequestException(
          'Delivery address is required for delivery orders.',
        );
      }
      if (dto.deliveryLat == null || dto.deliveryLng == null) {
        throw new BadRequestException(
          'deliveryLat and deliveryLng are required for delivery orders.',
        );
      }

      const zone = findInnermostZone(
        { lat: dto.deliveryLat, lng: dto.deliveryLng },
        restaurant.deliveryZones,
      );
      if (!zone) {
        throw new BadRequestException(
          'Delivery is not available at this location.',
        );
      }

      deliveryAmount = Number(zone.deliveryAmount.toString());
      deliveryZoneId = zone.id;
      deliveryLat = dto.deliveryLat;
      deliveryLng = dto.deliveryLng;
    }

    const totalAmount = itemsTotal.add(
      new Prisma.Decimal(deliveryAmount.toFixed(2)),
    );

    return this.prisma.publicOrder.create({
      data: {
        restaurantId: dto.restaurantId,
        saleType: dto.saleType,
        customerName: dto.customerName,
        customerMobile: dto.customerMobile,
        deliveryAddress:
          dto.saleType === MenuType.DELIVERY ? dto.deliveryAddress : null,
        deliveryLat,
        deliveryLng,
        deliveryAmount: new Prisma.Decimal(deliveryAmount.toFixed(2)),
        deliveryZoneId,
        totalAmount: totalAmount.toDecimalPlaces(2),
        remarks: dto.remarks || null,
        lines: {
          create: lines.map(({ addons, ...line }) => ({
            ...line,
            addons: addons.length ? { create: addons } : undefined,
          })),
        },
      },
      include: {
        deliveryZone: {
          select: { id: true, name: true, deliveryAmount: true },
        },
        lines: {
          include: {
            addons: true,
          },
        },
      },
    });
  }

  async getPublicOrderById(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.publicOrder.findFirst({
      where: { id, restaurantId },
      include: {
        deliveryZone: {
          select: { id: true, name: true, deliveryAmount: true },
        },
        lines: {
          include: {
            addons: true,
          },
        },
      },
    });
    if (!order) {
      throw new NotFoundException('Public order not found.');
    }
    return order;
  }

  async listPendingPublicOrders(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.publicOrder.findMany({
      where: {
        restaurantId,
        status: 'PENDING',
      },
      include: {
        deliveryZone: {
          select: { id: true, name: true, deliveryAmount: true },
        },
        lines: {
          include: {
            addons: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  async checkActiveRegisters(restaurantId: string) {
    const activeRegistersCount = await this.prisma.register.count({
      where: {
        restaurantId,
        isActive: true,
        occupiedBySessionId: { not: null },
      },
    });
    return { anyRegisterInUse: activeRegistersCount > 0 };
  }

  async declinePublicOrder(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const order = await this.prisma.publicOrder.findFirst({
      where: { id, restaurantId },
      select: { id: true, status: true },
    });
    if (!order) {
      throw new NotFoundException('Public order not found.');
    }
    if (order.status !== 'PENDING') {
      throw new BadRequestException('Only pending orders can be declined.');
    }
    return this.prisma.publicOrder.update({
      where: { id },
      data: { status: 'DENIED' },
    });
  }

  private emptyToNull(value?: string | null): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private formatAddonSummary(
    addons: { addonName: string; quantity: Prisma.Decimal }[],
  ): string | null {
    if (addons.length === 0) return null;
    return addons
      .map((addon) => {
        const qty = Number(addon.quantity.toString());
        return qty > 1 ? `${addon.addonName} × ${qty}` : addon.addonName;
      })
      .join(', ');
  }

  private mapClearedOrder(row: {
    id: string;
    orderId: string | null;
    invoiceId: string | null;
    saleType: MenuType;
    tableName: string | null;
    waiterName: string | null;
    customerName: string | null;
    customerMobile: string | null;
    cashierName: string;
    totalAmount: Prisma.Decimal;
    remarks: string | null;
    clearedAt: Date;
    createdAt: Date;
    lines: {
      id: string;
      menuItemName: string;
      variantName: string | null;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      netAmount: Prisma.Decimal;
      addonSummary: string | null;
    }[];
  }) {
    return {
      id: row.id,
      orderId: row.orderId,
      invoiceId: row.invoiceId,
      saleType: row.saleType,
      tableName: row.tableName,
      waiterName: row.waiterName,
      customerName: row.customerName,
      customerMobile: row.customerMobile,
      cashierName: row.cashierName,
      totalAmount: this.decimalToNumber(row.totalAmount),
      remarks: row.remarks,
      clearedAt: row.clearedAt,
      createdAt: row.createdAt,
      lines: row.lines.map((line) => ({
        id: line.id,
        menuItemName: line.menuItemName,
        variantName: line.variantName,
        quantity: Number(line.quantity.toString()),
        unitPrice: this.decimalToNumber(line.unitPrice),
        netAmount: this.decimalToNumber(line.netAmount),
        addonSummary: line.addonSummary,
      })),
    };
  }

  async createClearedOrder(actor: AuthUser, dto: CreateClearedOrderDto) {
    const restaurantId = this.requireRestaurant(actor);
    const cashier = await this.prisma.user.findFirst({
      where: { id: actor.sub },
      select: { name: true },
    });
    const cashierUserId = actor.sub;
    const cashierName =
      this.emptyToNull(dto.cashierName) ?? cashier?.name ?? 'Cashier';

    const requestedOrderId = this.emptyToNull(dto.orderId);
    const isServerOrder =
      Boolean(requestedOrderId) && !requestedOrderId!.startsWith('local-');

    if (isServerOrder && requestedOrderId) {
      const order = await this.prisma.order.findFirst({
        where: { id: requestedOrderId, restaurantId },
        include: {
          lines: { include: { addons: true } },
          payments: { select: { id: true } },
          table: { select: { id: true, name: true } },
          waiter: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, mobileNumber: true } },
        },
      });
      if (!order) {
        throw new NotFoundException('Order not found.');
      }
      if (order.status === OrderStatus.CLEARED) {
        throw new ConflictException('Order is already cleared.');
      }
      // Unpaid takeaway/delivery orders are saved as CLOSED + PENDING, so
      // "pending" (as in the POS pending list) is any non-voided unpaid sale.
      const clearableStatuses: OrderStatus[] = [
        OrderStatus.OPEN,
        OrderStatus.CLOSED,
      ];
      if (
        !clearableStatuses.includes(order.status) ||
        order.orderType !== OrderType.SALE ||
        order.paymentStatus !== OrderPaymentStatus.PENDING ||
        order.payments.length > 0
      ) {
        throw new BadRequestException(
          'Only pending (unpaid) orders can be cleared.',
        );
      }

      const kotLines = order.lines.filter((line) => line.kotPrintedAt);
      const sourceLines = kotLines.length > 0 ? kotLines : order.lines;
      if (sourceLines.length === 0) {
        throw new BadRequestException('No order lines to clear.');
      }
      // When only part of the order reached the kitchen, the snapshot total
      // must match the snapshot lines, not the whole bill.
      const totalAmount =
        sourceLines.length === order.lines.length
          ? order.totalAmount
          : sourceLines.reduce(
              (sum, line) =>
                sum.add(new Prisma.Decimal(line.netAmount.toString())),
              new Prisma.Decimal(0),
            );

      const created = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.order.updateMany({
          where: {
            id: order.id,
            restaurantId,
            status: { in: clearableStatuses },
            paymentStatus: OrderPaymentStatus.PENDING,
          },
          data: { status: OrderStatus.CLEARED },
        });
        if (claimed.count !== 1) {
          throw new ConflictException(
            'Order changed while clearing. Refresh and try again.',
          );
        }
        if (order.tableId) {
          await this.releaseTableForOrderOp(order.tableId, order.id, tx);
        }
        // Return the stock the order consumed, the same way voidOrder does.
        const usedMovements = await tx.inventoryMovement.findMany({
          where: { orderId: order.id, kind: InventoryMovementKind.ORDER_USE },
          select: { inventoryItemId: true, quantityDelta: true },
        });
        for (const m of usedMovements) {
          const restoreQty = new Prisma.Decimal(m.quantityDelta.toString()).mul(
            -1,
          );
          await tx.inventoryItem.update({
            where: { id: m.inventoryItemId },
            data: { currentStock: { increment: restoreQty } },
          });
          await tx.inventoryMovement.create({
            data: {
              restaurantId,
              inventoryItemId: m.inventoryItemId,
              quantityDelta: restoreQty,
              kind: InventoryMovementKind.VOID_RESTORE,
              description: 'clear restore',
              orderId: order.id,
            },
          });
        }
        await tx.orderAuditEvent.create({
          data: {
            orderId: order.id,
            restaurantId,
            actorUserId: actor.sub,
            eventType: OrderAuditEventType.CLEARED,
          },
        });
        return tx.clearedOrder.create({
          data: {
            restaurantId,
            orderId: order.id,
            invoiceId: order.invoiceId,
            saleType: order.saleType,
            tableId: order.tableId,
            tableName: order.table?.name ?? this.emptyToNull(dto.tableName),
            waiterUserId: order.waiterUserId,
            waiterName: order.waiter?.name ?? this.emptyToNull(dto.waiterName),
            customerId: order.customerId,
            customerName:
              this.emptyToNull(order.customerName) ??
              order.customer?.name ??
              this.emptyToNull(dto.customerName),
            customerMobile:
              this.emptyToNull(order.customerMobile) ??
              order.customer?.mobileNumber ??
              this.emptyToNull(dto.customerMobile),
            cashierUserId,
            cashierName,
            registerId: order.registerId ?? actor.registerId,
            totalAmount,
            remarks: order.remarks,
            lines: {
              create: sourceLines.map((line) => ({
                menuItemName: line.menuItemName,
                variantName: line.variantName,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                netAmount: line.netAmount,
                addonSummary: this.formatAddonSummary(line.addons),
              })),
            },
          },
          include: { lines: true },
        });
      });
      return this.mapClearedOrder(created);
    }

    const snapshotLines = dto.lines ?? [];
    if (snapshotLines.length === 0) {
      throw new BadRequestException(
        'Order lines are required when no server order is provided.',
      );
    }

    const created = await this.prisma.clearedOrder.create({
      data: {
        restaurantId,
        orderId: null,
        invoiceId: this.emptyToNull(dto.invoiceId),
        saleType: dto.saleType ?? MenuType.DINEIN,
        tableId: this.emptyToNull(dto.tableId),
        tableName: this.emptyToNull(dto.tableName),
        waiterUserId: this.emptyToNull(dto.waiterUserId),
        waiterName: this.emptyToNull(dto.waiterName),
        customerId: this.emptyToNull(dto.customerId),
        customerName: this.emptyToNull(dto.customerName),
        customerMobile: this.emptyToNull(dto.customerMobile),
        cashierUserId,
        cashierName,
        registerId: this.emptyToNull(dto.registerId) ?? actor.registerId,
        totalAmount: new Prisma.Decimal(
          Number.isFinite(dto.totalAmount) ? Number(dto.totalAmount) : 0,
        ),
        remarks: this.emptyToNull(dto.remarks),
        lines: {
          create: snapshotLines.map((line) => ({
            menuItemName: line.menuItemName.trim(),
            variantName: this.emptyToNull(line.variantName),
            quantity: new Prisma.Decimal(line.quantity),
            unitPrice: new Prisma.Decimal(line.unitPrice),
            netAmount: new Prisma.Decimal(line.netAmount),
            addonSummary: this.emptyToNull(line.addonSummary),
          })),
        },
      },
      include: { lines: true },
    });
    return this.mapClearedOrder(created);
  }

  async listClearedOrders(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const rows = await this.prisma.clearedOrder.findMany({
      where: { restaurantId },
      include: { lines: true },
      orderBy: { clearedAt: 'desc' },
    });
    return rows.map((row) => this.mapClearedOrder(row));
  }
}
