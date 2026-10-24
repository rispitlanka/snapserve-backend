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
import {
  CancelPurchaseReturnDto,
  CreatePurchaseReturnDto,
} from './dto/purchase-return.dto';
import { purchaseOwed } from './purchase-balance';

const MONEY_DECIMAL_PLACES = 3;
/** Clock skew allowed for a client-supplied returnDate. */
const RETURN_DATE_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

const returnInclude = {
  lines: true,
  createdBy: { select: { id: true, name: true } },
  cancelledBy: { select: { id: true, name: true } },
} satisfies Prisma.PurchaseReturnInclude;

const dec = (value: Prisma.Decimal | number | string) =>
  new Prisma.Decimal(value.toString());

const money = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(MONEY_DECIMAL_PLACES, Prisma.Decimal.ROUND_HALF_UP);

@Injectable()
export class PurchaseReturnsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  /** Row lock on the purchase: serialises returns, cancels and settlements. */
  private async lockPurchase(
    tx: Prisma.TransactionClient,
    purchaseId: string,
    restaurantId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Purchase"
      WHERE id = ${purchaseId} AND "restaurantId" = ${restaurantId}
      FOR UPDATE`;
    if (rows.length === 0) {
      throw new NotFoundException('Purchase not found.');
    }
  }

  private nextPaymentStatus(
    paymentMethod: PurchasePaymentMethod,
    owed: Prisma.Decimal,
  ): PurchasePaymentStatus {
    if (paymentMethod !== PurchasePaymentMethod.CREDIT) {
      return PurchasePaymentStatus.PAID;
    }
    return owed.lte(0)
      ? PurchasePaymentStatus.PAID
      : PurchasePaymentStatus.CREDIT;
  }

  private rethrow(err: unknown, action: string): never {
    if (err instanceof HttpException) throw err;
    throw new BadRequestException(
      `Could not ${action}. Nothing was saved. ${getPublicErrorMessage(err)}`,
    );
  }

  listForPurchase(actor: AuthUser, purchaseId: string) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.purchaseReturn.findMany({
      where: { purchaseId, restaurantId },
      include: returnInclude,
      orderBy: { returnDate: 'desc' },
    });
  }

  async create(
    actor: AuthUser,
    purchaseId: string,
    dto: CreatePurchaseReturnDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);

    const seen = new Set<string>();
    for (const line of dto.lines) {
      if (seen.has(line.purchaseItemId)) {
        throw new BadRequestException(
          'Each purchase line can appear only once in a return.',
        );
      }
      seen.add(line.purchaseItemId);
    }

    const returnDate = dto.returnDate ? new Date(dto.returnDate) : new Date();
    if (returnDate.getTime() > Date.now() + RETURN_DATE_FUTURE_TOLERANCE_MS) {
      throw new BadRequestException('Return date cannot be in the future.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockPurchase(tx, purchaseId, restaurantId);

        const purchase = await tx.purchase.findUniqueOrThrow({
          where: { id: purchaseId },
          include: {
            items: true,
            payments: { select: { amount: true } },
            returns: {
              where: { status: PurchaseReturnStatus.ACTIVE },
              include: { lines: true },
            },
          },
        });

        const receiveDay = new Date(purchase.receiveDate);
        receiveDay.setHours(0, 0, 0, 0);
        if (returnDate.getTime() < receiveDay.getTime()) {
          throw new BadRequestException(
            'Return date cannot be before the purchase was received.',
          );
        }

        const returnedByItem = new Map<
          string,
          { qty: Prisma.Decimal; value: Prisma.Decimal }
        >();
        for (const r of purchase.returns) {
          for (const l of r.lines) {
            const prev = returnedByItem.get(l.purchaseItemId) ?? {
              qty: dec(0),
              value: dec(0),
            };
            returnedByItem.set(l.purchaseItemId, {
              qty: prev.qty.add(dec(l.quantity)),
              value: prev.value.add(dec(l.total)),
            });
          }
        }

        // Value every line at its original purchase price. The last units of
        // a line take the exact remainder so returns never drift from the
        // line total through rounding.
        const lineData = dto.lines.map((line) => {
          const item = purchase.items.find((i) => i.id === line.purchaseItemId);
          if (!item) {
            throw new BadRequestException(
              'A returned line does not belong to this purchase.',
            );
          }
          const bought = dec(item.quantity);
          const already = returnedByItem.get(item.id) ?? {
            qty: dec(0),
            value: dec(0),
          };
          const returnable = bought.sub(already.qty);
          const qty = dec(line.quantity);
          if (qty.gt(returnable)) {
            throw new BadRequestException(
              `Only ${returnable.toString()} of "${item.itemName}" can still be returned.`,
            );
          }
          const lineTotal = dec(item.total);
          const total = qty.eq(returnable)
            ? lineTotal.sub(already.value)
            : money(lineTotal.mul(qty).div(bought));
          return {
            purchaseItemId: item.id,
            inventoryItemId: item.inventoryItemId,
            itemName: item.itemName,
            quantity: qty,
            unitPrice: dec(item.purchasePrice),
            total,
          };
        });

        // Stock: only units still on hand can go back. The guarded decrement
        // also protects against sales consuming the stock concurrently.
        const qtyByInventory = new Map<string, Prisma.Decimal>();
        for (const l of lineData) {
          qtyByInventory.set(
            l.inventoryItemId,
            (qtyByInventory.get(l.inventoryItemId) ?? dec(0)).add(l.quantity),
          );
        }
        for (const [inventoryItemId, qty] of qtyByInventory) {
          const updated = await tx.inventoryItem.updateMany({
            where: {
              id: inventoryItemId,
              restaurantId,
              currentStock: { gte: qty },
            },
            data: { currentStock: { decrement: qty } },
          });
          if (updated.count !== 1) {
            const inv = await tx.inventoryItem.findUnique({
              where: { id: inventoryItemId },
              select: { name: true, currentStock: true },
            });
            throw new BadRequestException(
              `Only ${dec(inv?.currentStock ?? 0).toString()} of "${inv?.name ?? 'this item'}" is in stock, so ${qty.toString()} cannot be returned.`,
            );
          }
          await tx.inventoryMovement.create({
            data: {
              restaurantId,
              inventoryItemId,
              quantityDelta: qty.mul(-1),
              kind: InventoryMovementKind.PURCHASE_RETURN,
              description: 'purchase return',
              purchaseId,
            },
          });
        }

        // Money: reduce what is owed first; the supplier refunds the rest.
        const totalValue = lineData.reduce(
          (acc, l) => acc.add(l.total),
          dec(0),
        );
        const owedBefore = purchaseOwed(purchase);
        const applied = Prisma.Decimal.min(totalValue, owedBefore);
        const refund = totalValue.sub(applied);

        let refundMethod: 'CASH' | 'BANK_TRANSFER' | null = null;
        let registerId: string | null = null;
        let registerAccountId: string | null = null;
        if (refund.gt(0)) {
          if (!dto.refundMethod) {
            throw new BadRequestException(
              `Choose how the supplier refunds ${refund.toFixed(MONEY_DECIMAL_PLACES)}: cash or bank transfer.`,
            );
          }
          refundMethod = dto.refundMethod;
          if (refundMethod === 'CASH') {
            if (!dto.registerId) {
              throw new BadRequestException(
                'Select the register that receives the cash refund.',
              );
            }
            const account = await tx.registerAccount.findFirst({
              where: {
                registerId: dto.registerId,
                restaurantId,
                closedAt: null,
              },
              select: { id: true },
            });
            if (!account) {
              throw new BadRequestException(
                'That register is closed. Open it to receive a cash refund, or choose bank transfer.',
              );
            }
            registerId = dto.registerId;
            registerAccountId = account.id;
          }
        }

        const created = await tx.purchaseReturn.create({
          data: {
            restaurantId,
            purchaseId,
            returnDate,
            reason: dto.reason?.trim() || null,
            totalValue,
            appliedToOutstanding: applied,
            refundAmount: refund,
            refundMethod,
            registerId,
            registerAccountId,
            createdByUserId: actor.sub,
            lines: { create: lineData },
          },
          include: returnInclude,
        });

        await tx.purchase.update({
          where: { id: purchaseId },
          data: {
            paymentStatus: this.nextPaymentStatus(
              purchase.paymentMethod,
              owedBefore.sub(applied),
            ),
          },
        });

        return created;
      }, TX_OPTIONS);
    } catch (err) {
      this.rethrow(err, 'save this return');
    }
  }

  async cancel(
    actor: AuthUser,
    returnId: string,
    dto: CancelPurchaseReturnDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const target = await this.prisma.purchaseReturn.findFirst({
      where: { id: returnId, restaurantId },
      select: { purchaseId: true },
    });
    if (!target) {
      throw new NotFoundException('Purchase return not found.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockPurchase(tx, target.purchaseId, restaurantId);

        const ret = await tx.purchaseReturn.findUniqueOrThrow({
          where: { id: returnId },
          include: {
            lines: true,
            registerAccount: { select: { closedAt: true } },
          },
        });
        if (ret.status !== PurchaseReturnStatus.ACTIVE) {
          throw new ConflictException('This return is already cancelled.');
        }
        // The cash refund sits in a register session; once that session is
        // closed its count is final, so the refund can no longer be undone.
        if (
          ret.refundMethod === 'CASH' &&
          dec(ret.refundAmount).gt(0) &&
          (!ret.registerAccount || ret.registerAccount.closedAt !== null)
        ) {
          throw new BadRequestException(
            'The register session that received this cash refund is closed, so the return cannot be cancelled.',
          );
        }

        const qtyByInventory = new Map<string, Prisma.Decimal>();
        for (const l of ret.lines) {
          qtyByInventory.set(
            l.inventoryItemId,
            (qtyByInventory.get(l.inventoryItemId) ?? dec(0)).add(
              dec(l.quantity),
            ),
          );
        }
        for (const [inventoryItemId, qty] of qtyByInventory) {
          await tx.inventoryItem.update({
            where: { id: inventoryItemId },
            data: { currentStock: { increment: qty } },
          });
          await tx.inventoryMovement.create({
            data: {
              restaurantId,
              inventoryItemId,
              quantityDelta: qty,
              kind: InventoryMovementKind.PURCHASE_RETURN,
              description: 'purchase return cancelled',
              purchaseId: ret.purchaseId,
            },
          });
        }

        const cancelled = await tx.purchaseReturn.update({
          where: { id: returnId },
          data: {
            status: PurchaseReturnStatus.CANCELLED,
            cancelledAt: new Date(),
            cancelledByUserId: actor.sub,
            cancelReason: dto.reason?.trim() || null,
          },
          include: returnInclude,
        });

        const purchase = await tx.purchase.findUniqueOrThrow({
          where: { id: ret.purchaseId },
          include: {
            payments: { select: { amount: true } },
            returns: {
              where: { status: PurchaseReturnStatus.ACTIVE },
              select: { status: true, appliedToOutstanding: true },
            },
          },
        });
        await tx.purchase.update({
          where: { id: purchase.id },
          data: {
            paymentStatus: this.nextPaymentStatus(
              purchase.paymentMethod,
              purchaseOwed(purchase),
            ),
          },
        });

        return cancelled;
      }, TX_OPTIONS);
    } catch (err) {
      this.rethrow(err, 'cancel this return');
    }
  }
}
