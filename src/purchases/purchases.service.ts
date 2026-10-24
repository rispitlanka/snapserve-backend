import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InventoryMovementKind,
  Prisma,
  PurchasePaymentMethod,
  PurchasePaymentStatus,
  PurchaseReturnStatus,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { getPublicErrorMessage } from '../common/utils/prisma-error-mapper';
import { PrismaService } from '../prisma/prisma.service';
import { PurchaseCreditSettlementDto } from './dto/credit-settlement.dto';
import { CreatePurchaseDto } from './dto/create-purchase.dto';
import { SavePurchaseDraftDto } from './dto/save-purchase-draft.dto';
import {
  purchaseOwed,
  purchaseRefundedTotal,
  purchaseReturnedValue,
} from './purchase-balance';

const MONEY_DECIMAL_PLACES = 3;
const MONEY_TOLERANCE = 0.001;

const purchaseWithDetailsInclude = {
  supplier: true,
  restaurantAdmin: { select: { id: true, name: true } },
  items: true,
  payments: true,
} satisfies Prisma.PurchaseInclude;

type PurchaseWithDetails = Prisma.PurchaseGetPayload<{
  include: typeof purchaseWithDetailsInclude;
}>;

const purchaseListInclude = {
  supplier: true,
  restaurantAdmin: { select: { id: true, name: true } },
  items: {
    include: { inventoryItem: { select: { currentStock: true, unit: true } } },
  },
  returns: {
    include: {
      lines: true,
      createdBy: { select: { id: true, name: true } },
      cancelledBy: { select: { id: true, name: true } },
    },
    orderBy: { returnDate: 'desc' as const },
  },
  payments: {
    include: {
      registerAccount: { select: { closedAt: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.PurchaseInclude;

type PurchaseListRow = Prisma.PurchaseGetPayload<{
  include: typeof purchaseListInclude;
}>;

type PurchaseListPayment = PurchaseListRow['payments'][number];
type PurchaseListPaymentWithoutRegister = Omit<
  PurchaseListPayment,
  'registerAccount'
>;

@Injectable()
export class PurchasesService {
  constructor(private readonly prisma: PrismaService) {}

  private roundMoney(value: number): Prisma.Decimal {
    return new Prisma.Decimal(value.toFixed(MONEY_DECIMAL_PLACES));
  }

  private decimalToNumber(value: Prisma.Decimal): number {
    return Number(value.toFixed(MONEY_DECIMAL_PLACES));
  }

  private purchasePaidTotal(
    payments: { amount: Prisma.Decimal }[],
  ): Prisma.Decimal {
    return payments.reduce(
      (sum, p) => sum.add(new Prisma.Decimal(p.amount.toString())),
      new Prisma.Decimal(0),
    );
  }

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  async create(actor: AuthUser, dto: CreatePurchaseDto) {
    return this.createPostedPurchase(actor, dto);
  }

  createDraft(actor: AuthUser, dto: SavePurchaseDraftDto) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.purchaseDraft.create({
      data: {
        restaurantId,
        restaurantAdminId: actor.sub,
        payload: (dto.payload ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  listDrafts(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.purchaseDraft.findMany({
      where: { restaurantId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getDraftById(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const draft = await this.prisma.purchaseDraft.findFirst({
      where: { id, restaurantId },
    });
    if (!draft) {
      throw new NotFoundException('Purchase draft not found.');
    }
    return draft;
  }

  async updateDraft(actor: AuthUser, id: string, dto: SavePurchaseDraftDto) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.purchaseDraft.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Purchase draft not found.');
    }
    return this.prisma.purchaseDraft.update({
      where: { id },
      data: {
        payload: (dto.payload ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  async postDraft(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const draft = await this.prisma.purchaseDraft.findFirst({
      where: { id, restaurantId },
    });
    if (!draft) {
      throw new NotFoundException('Purchase draft not found.');
    }

    const dto = this.validateDraftPayloadForPosting(draft.payload);
    // The draft is deleted in the same transaction as the purchase, so a
    // retried post can never create the purchase (and its stock) twice.
    return this.createPostedPurchase(actor, dto, { draftId: draft.id });
  }

  private validateDraftPayloadForPosting(
    payload: Prisma.JsonValue,
  ): CreatePurchaseDto {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException(
        'Draft payload is incomplete. Save valid purchase fields before posting.',
      );
    }
    const raw = payload as Record<string, unknown>;

    const requiredString = (key: string): string => {
      const value = raw[key];
      if (typeof value !== 'string' || value.trim().length === 0) {
        throw new BadRequestException(`${key} is required to post a draft.`);
      }
      return value;
    };
    const optionalString = (key: string): string | undefined => {
      const value = raw[key];
      if (value === undefined || value === null || value === '') {
        return undefined;
      }
      if (typeof value !== 'string') {
        throw new BadRequestException(`${key} must be a string.`);
      }
      return value;
    };
    const requiredNumber = (key: string): number => {
      const value = raw[key];
      if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new BadRequestException(`${key} is required to post a draft.`);
      }
      return value;
    };

    const paymentMethod = requiredString('paymentMethod');
    if (
      paymentMethod !== PurchasePaymentMethod.CASH &&
      paymentMethod !== PurchasePaymentMethod.CREDIT
    ) {
      throw new BadRequestException(
        'paymentMethod must be CASH or CREDIT to post a draft.',
      );
    }

    const rawItems = raw.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new BadRequestException(
        'items is required and must contain at least one line to post a draft.',
      );
    }

    const items = rawItems.map((entry, idx) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new BadRequestException(`items[${idx}] must be an object.`);
      }
      const line = entry as Record<string, unknown>;
      const readLineString = (key: string): string => {
        const value = line[key];
        if (typeof value !== 'string' || value.trim().length === 0) {
          throw new BadRequestException(
            `items[${idx}].${key} is required to post a draft.`,
          );
        }
        return value;
      };
      const readLineNumber = (key: string): number => {
        const value = line[key];
        if (typeof value !== 'number' || Number.isNaN(value)) {
          throw new BadRequestException(
            `items[${idx}].${key} is required to post a draft.`,
          );
        }
        return value;
      };
      const descriptionValue = line.description;
      let description: string | undefined;
      if (descriptionValue === undefined || descriptionValue === null) {
        description = undefined;
      } else if (typeof descriptionValue === 'string') {
        description = descriptionValue;
      } else if (
        typeof descriptionValue === 'number' &&
        !Number.isNaN(descriptionValue)
      ) {
        description = String(descriptionValue);
      } else {
        throw new BadRequestException(
          `items[${idx}].description must be a string or number.`,
        );
      }
      return {
        inventoryItemId: readLineString('inventoryItemId'),
        itemName: readLineString('itemName'),
        quantity: readLineNumber('quantity'),
        description,
        purchasePrice: readLineNumber('purchasePrice'),
        sellingPrice: readLineNumber('sellingPrice'),
        total: readLineNumber('total'),
      };
    });

    return {
      supplierId: requiredString('supplierId'),
      receiveDate: requiredString('receiveDate'),
      creditDueDate: optionalString('creditDueDate'),
      notes: optionalString('notes'),
      refNo: optionalString('refNo'),
      paymentMethod,
      subTotal: requiredNumber('subTotal'),
      registerId: optionalString('registerId'),
      items,
    };
  }

  private async createPostedPurchase(
    actor: AuthUser,
    dto: CreatePurchaseDto,
    options: { draftId?: string } = {},
  ): Promise<PurchaseWithDetails> {
    const restaurantId = this.requireRestaurant(actor);
    const isCreditPurchase = dto.paymentMethod === PurchasePaymentMethod.CREDIT;

    if (isCreditPurchase && !dto.creditDueDate) {
      throw new BadRequestException(
        'creditDueDate is required when paymentMethod is CREDIT.',
      );
    }
    if (!isCreditPurchase && dto.creditDueDate) {
      throw new BadRequestException(
        'creditDueDate is only allowed when paymentMethod is CREDIT.',
      );
    }
    if (dto.creditDueDate) {
      const receiveDate = new Date(dto.receiveDate);
      const creditDueDate = new Date(dto.creditDueDate);
      if (creditDueDate.getTime() < receiveDate.getTime()) {
        throw new BadRequestException(
          'creditDueDate must be on or after receiveDate.',
        );
      }
    }

    const sum = dto.items.reduce((acc, line) => acc + line.total, 0);
    if (Math.abs(sum - dto.subTotal) > MONEY_TOLERANCE) {
      throw new BadRequestException(
        'subTotal must equal the sum of all line totals.',
      );
    }

    const supplier = await this.prisma.supplier.findFirst({
      where: { id: dto.supplierId, restaurantId },
    });
    if (!supplier) {
      throw new NotFoundException('Supplier not found for this restaurant.');
    }

    const itemIds = [...new Set(dto.items.map((i) => i.inventoryItemId))];
    const invItems = await this.prisma.inventoryItem.findMany({
      where: { id: { in: itemIds }, restaurantId },
      select: { id: true },
    });
    if (invItems.length !== itemIds.length) {
      throw new BadRequestException(
        'One or more inventory items are invalid for this restaurant.',
      );
    }

    const isCashPayment =
      dto.paymentMethod === PurchasePaymentMethod.CASH && dto.subTotal > 0;
    let registerAccountId: string | undefined;
    if (isCashPayment && dto.registerId) {
      const openAccount = await this.prisma.registerAccount.findFirst({
        where: { registerId: dto.registerId, restaurantId, closedAt: null },
        select: { id: true },
      });
      if (openAccount) {
        registerAccountId = openAccount.id;
      }
    }

    // Purchase, cash payment, stock and stock movements (and the draft, when
    // posting one) are written in one transaction: any failure, including a
    // dropped connection, rolls back every step.
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (options.draftId) {
            const removed = await tx.purchaseDraft.deleteMany({
              where: { id: options.draftId, restaurantId },
            });
            if (removed.count !== 1) {
              throw new ConflictException(
                'This draft has already been posted.',
              );
            }
          }

          const purchase = await tx.purchase.create({
            data: {
              restaurantId,
              supplierId: dto.supplierId,
              receiveDate: new Date(dto.receiveDate),
              creditDueDate: dto.creditDueDate
                ? new Date(dto.creditDueDate)
                : null,
              notes: dto.notes,
              refNo: dto.refNo,
              paymentMethod: dto.paymentMethod,
              paymentStatus:
                dto.paymentMethod === PurchasePaymentMethod.CREDIT
                  ? PurchasePaymentStatus.CREDIT
                  : PurchasePaymentStatus.PAID,
              restaurantAdminId: actor.sub,
              subTotal: this.roundMoney(dto.subTotal),
              items: {
                create: dto.items.map((line) => ({
                  inventoryItemId: line.inventoryItemId,
                  itemName: line.itemName,
                  quantity: new Prisma.Decimal(line.quantity),
                  description: line.description ?? 'purchase',
                  purchasePrice: this.roundMoney(line.purchasePrice),
                  sellingPrice: this.roundMoney(line.sellingPrice),
                  total: this.roundMoney(line.total),
                })),
              },
            },
            include: purchaseWithDetailsInclude,
          });

          if (isCashPayment) {
            const payment = await tx.purchasePayment.create({
              data: {
                purchaseId: purchase.id,
                method: 'CASH',
                amount: this.roundMoney(dto.subTotal),
                note: 'Initial cash payment',
                ...(dto.registerId
                  ? { registerId: dto.registerId, registerAccountId }
                  : {}),
              },
            });
            purchase.payments.push(payment);
          }

          for (const pItem of purchase.items) {
            const qty = new Prisma.Decimal(pItem.quantity.toString());
            await tx.inventoryItem.update({
              where: { id: pItem.inventoryItemId },
              data: { currentStock: { increment: qty } },
            });
            await tx.inventoryMovement.create({
              data: {
                restaurantId,
                inventoryItemId: pItem.inventoryItemId,
                quantityDelta: qty,
                kind: InventoryMovementKind.PURCHASE,
                description: 'purchase',
                purchaseId: purchase.id,
              },
            });
          }

          return purchase;
        },
        { maxWait: 10_000, timeout: 30_000 },
      );
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadRequestException(
        `Could not save this purchase. Nothing was saved. ${getPublicErrorMessage(err)}`,
      );
    }
  }

  async list(actor: AuthUser, registerId?: string) {
    const restaurantId = this.requireRestaurant(actor);

    let isRegisterClosed = false;
    const targetRegisterId = registerId || actor.registerId;
    if (targetRegisterId) {
      const openAccount = await this.prisma.registerAccount.findFirst({
        where: { registerId: targetRegisterId, restaurantId, closedAt: null },
        select: { id: true },
      });
      isRegisterClosed = !openAccount;
    }

    const purchases = await this.prisma.purchase
      .findMany({
        where: { restaurantId },
        include: purchaseListInclude,
        orderBy: { receiveDate: 'desc' },
      })
      .then((rows: PurchaseListRow[]) =>
        rows.map((p) => {
          const paidTotal = this.purchasePaidTotal(p.payments);
          const outstanding = purchaseOwed(p);

          // Per line: how much was already returned and how much can still
          // go back (limited by what is left of the line and by stock).
          const returnedQtyByItem = new Map<string, Prisma.Decimal>();
          for (const r of p.returns) {
            if (r.status !== PurchaseReturnStatus.ACTIVE) continue;
            for (const l of r.lines) {
              returnedQtyByItem.set(
                l.purchaseItemId,
                (
                  returnedQtyByItem.get(l.purchaseItemId) ??
                  new Prisma.Decimal(0)
                ).add(new Prisma.Decimal(l.quantity.toString())),
              );
            }
          }
          const items = p.items.map(({ inventoryItem, ...item }) => {
            const returnedQuantity =
              returnedQtyByItem.get(item.id) ?? new Prisma.Decimal(0);
            const remaining = new Prisma.Decimal(item.quantity.toString()).sub(
              returnedQuantity,
            );
            const stock = new Prisma.Decimal(
              inventoryItem.currentStock.toString(),
            );
            const returnable = Prisma.Decimal.max(
              0,
              Prisma.Decimal.min(remaining, stock),
            );
            return {
              ...item,
              unit: inventoryItem.unit,
              currentStock: stock,
              returnedQuantity,
              returnableQuantity: returnable,
            };
          });

          // Check if register accounts associated with cash payments are closed.
          const cashPayments = p.payments.filter(
            (pay) => pay.method === 'CASH',
          );
          // Only a cash purchase is final once its register session closes;
          // a credit purchase's earlier cash settlements don't lock it.
          const isPurchaseRegisterClosed =
            p.paymentMethod === PurchasePaymentMethod.CASH &&
            cashPayments.length > 0 &&
            cashPayments.some(
              (pay) =>
                pay.registerAccount && pay.registerAccount.closedAt !== null,
            );

          // Remove registerAccount from the returned payment objects to keep payload identical to database schema
          const cleanedPayments: PurchaseListPaymentWithoutRegister[] =
            p.payments.map((pay) => {
              const { registerAccount, ...payRest } = pay;
              void registerAccount;
              return payRest;
            });

          return {
            ...p,
            items,
            payments: cleanedPayments,
            paidTotal,
            outstanding,
            returnedTotal: purchaseReturnedValue(p),
            refundedTotal: purchaseRefundedTotal(p),
            isRegisterClosed: isPurchaseRegisterClosed,
          };
        }),
      );

    return {
      isRegisterClosed,
      purchases,
    };
  }

  async settleCredit(
    actor: AuthUser,
    purchaseId: string,
    dto: PurchaseCreditSettlementDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);

    const payAmount = this.roundMoney(dto.amount);
    if (payAmount.lte(0)) {
      throw new BadRequestException('Amount must be greater than zero.');
    }

    const isCash = dto.method === 'CASH';
    if (isCash && !dto.registerId) {
      throw new BadRequestException(
        'Select the register the cash is paid from.',
      );
    }

    // Locked and re-read inside the transaction so a settlement can never
    // race a purchase return (or another settlement) into overpaying.
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "Purchase"
            WHERE id = ${purchaseId} AND "restaurantId" = ${restaurantId}
            FOR UPDATE`;
          if (locked.length === 0) {
            throw new NotFoundException('Purchase not found.');
          }
          const purchase = await tx.purchase.findUniqueOrThrow({
            where: { id: purchaseId },
            include: {
              payments: { select: { amount: true } },
              returns: {
                where: { status: PurchaseReturnStatus.ACTIVE },
                select: { status: true, appliedToOutstanding: true },
              },
            },
          });
          if (purchase.paymentMethod !== PurchasePaymentMethod.CREDIT) {
            throw new BadRequestException(
              'Only purchases marked as CREDIT can be settled later.',
            );
          }

          const outstanding = purchaseOwed(purchase);
          if (outstanding.lte(0)) {
            throw new BadRequestException(
              'This purchase has no outstanding credit balance.',
            );
          }
          if (payAmount.gt(outstanding)) {
            throw new BadRequestException(
              `Amount exceeds outstanding balance (${this.decimalToNumber(outstanding)}).`,
            );
          }

          // Cash must leave an open register session, or it would never
          // show up in any register count.
          let registerAccountId: string | undefined;
          if (isCash) {
            const openAccount = await tx.registerAccount.findFirst({
              where: {
                registerId: dto.registerId,
                restaurantId,
                closedAt: null,
              },
              select: { id: true },
            });
            if (!openAccount) {
              throw new BadRequestException(
                'That register is closed. Open it to pay in cash, or choose another payment method.',
              );
            }
            registerAccountId = openAccount.id;
          }

          await tx.purchasePayment.create({
            data: {
              purchaseId,
              method: dto.method,
              amount: payAmount,
              note: dto.note?.trim() || null,
              ...(isCash
                ? { registerId: dto.registerId, registerAccountId }
                : {}),
            },
          });
          await tx.purchase.update({
            where: { id: purchaseId },
            data: {
              paymentStatus: outstanding.sub(payAmount).lte(0)
                ? PurchasePaymentStatus.PAID
                : PurchasePaymentStatus.CREDIT,
            },
          });
        },
        { maxWait: 10_000, timeout: 30_000 },
      );
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadRequestException(
        `Could not record this settlement. Nothing was saved. ${getPublicErrorMessage(err)}`,
      );
    }

    const updated = await this.prisma.purchase.findFirstOrThrow({
      where: { id: purchaseId, restaurantId },
      include: {
        supplier: true,
        restaurantAdmin: { select: { id: true, name: true } },
        items: true,
        payments: { orderBy: { createdAt: 'asc' } },
        returns: {
          where: { status: PurchaseReturnStatus.ACTIVE },
          select: {
            status: true,
            appliedToOutstanding: true,
            totalValue: true,
            refundAmount: true,
          },
        },
      },
    });

    return {
      ...updated,
      paidTotal: this.purchasePaidTotal(updated.payments),
      outstanding: purchaseOwed(updated),
      returnedTotal: purchaseReturnedValue(updated),
      refundedTotal: purchaseRefundedTotal(updated),
    };
  }
}
