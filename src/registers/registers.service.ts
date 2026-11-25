import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderPayMethod,
  OrderPaymentStatus,
  OrderStatus,
  OrderType,
  Prisma,
  PurchaseReturnStatus,
  PurchaseSettlementMethod,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { EmailService } from '../common/email/email.service';
import { isCreditSettlementPayment } from '../orders/credit-settlement-payment';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRegisterDto } from './dto/create-register.dto';
import { UpdateRegisterDto } from './dto/update-register.dto';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto';
import { CloseAccountDto } from './dto/close-account.dto';

@Injectable()
export class RegistersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
    private readonly emailService: EmailService,
  ) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  async create(actor: AuthUser, dto: CreateRegisterDto) {
    const restaurantId = this.requireRestaurant(actor);
    try {
      return await this.prisma.register.create({
        data: {
          restaurantId,
          name: dto.name.trim(),
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Register name already exists.');
      }
      throw error;
    }
  }

  list(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.register.findMany({
      where: { restaurantId },
      include: {
        occupiedBySession: {
          include: {
            cashier: { select: { id: true, name: true } },
          },
        },
        accounts: {
          where: { closedAt: null },
          select: {
            openedByUserId: true,
            openedBy: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAccountOrders(actor: AuthUser, pendingOnly = false) {
    if (!actor.registerId) {
      throw new ForbiddenException('No register selected.');
    }
    const restaurantId = this.requireRestaurant(actor);

    const account = await this.prisma.registerAccount.findFirst({
      where: { registerId: actor.registerId, restaurantId, closedAt: null },
      select: { id: true },
    });
    if (!account) {
      throw new NotFoundException('No open account found for this register.');
    }

    if (pendingOnly) {
      return this.ordersService.listPendingByRegisterId(
        actor.registerId,
        restaurantId,
      );
    }

    return this.ordersService.listByAccountId(
      account.id,
      restaurantId,
      pendingOnly,
    );
  }

  async closeAccount(actor: AuthUser, dto: CloseAccountDto) {
    if (!actor.registerId) {
      throw new ForbiddenException('No register selected.');
    }
    const restaurantId = this.requireRestaurant(actor);

    const account = await this.prisma.registerAccount.findFirst({
      where: { registerId: actor.registerId, restaurantId, closedAt: null },
    });
    if (!account) {
      throw new NotFoundException('No open account found for this register.');
    }
    if (account.openedByUserId !== actor.sub) {
      throw new ForbiddenException(
        'Only the cashier who opened this register can close it.',
      );
    }

    // Calculate Expected Closing Balance BEFORE closing the account
    const summary = await this.currentAccountPaymentSummary(actor);
    const expectedClosingBalance = summary.expectedClosingBalance;
    const closingBalanceOnHand = expectedClosingBalance - dto.cashOutAtClose;

    const [closedAccount, restaurant, orders, payments, refunds] =
      await Promise.all([
        this.prisma.registerAccount.update({
          where: { id: account.id },
          data: {
            closedAt: new Date(),
            closedByUserId: actor.sub,
            cashOutAtClose: dto.cashOutAtClose,
            closingBalance: expectedClosingBalance,
            closingBalanceOnHand,
          },
          include: {
            register: { select: { id: true, name: true } },
            openedBy: { select: { id: true, name: true } },
            closedBy: { select: { id: true, name: true } },
          },
        }),
        this.prisma.restaurant.findUnique({
          where: { id: restaurantId },
          select: { name: true, email: true },
        }),
        this.prisma.order.findMany({
          where: { registerAccountId: account.id, restaurantId },
          select: {
            orderType: true,
            status: true,
            paymentStatus: true,
            totalAmount: true,
            returnedAmount: true,
            payments: { select: { method: true, amount: true } },
          },
        }),
        this.prisma.orderPayment.findMany({
          where: {
            registerAccountId: account.id,
            order: {
              status: { not: OrderStatus.VOIDED },
            },
          },
          select: { method: true, amount: true },
        }),
        this.prisma.orderRefund.findMany({
          where: {
            registerAccountId: account.id,
            order: {
              status: { not: OrderStatus.VOIDED },
            },
          },
          select: { method: true, amount: true },
        }),
      ]);

    if (restaurant?.email) {
      const html = this.buildAccountSummaryEmail({
        restaurantName: restaurant.name,
        registerName: closedAccount.register?.name ?? actor.registerId,
        openedAt: account.openedAt,
        closedAt: closedAccount.closedAt!,
        openedBy: closedAccount.openedBy?.name ?? 'Unknown',
        closedBy: closedAccount.closedBy?.name ?? 'Unknown',
        orders,
        payments,
        refunds,
      });

      this.emailService
        .sendMail(
          restaurant.email,
          `Register Closed – ${closedAccount.register?.name} | ${new Date().toLocaleDateString('en-GB')}`,
          html,
        )
        .catch(() => {});
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.refreshSession.updateMany({
        where: {
          revokedAt: null,
          OR: [{ userId: actor.sub }, { registerId: actor.registerId }],
        },
        data: { revokedAt: now },
      }),
      this.prisma.register.updateMany({
        where: { id: actor.registerId, restaurantId },
        data: { occupiedBySessionId: null },
      }),
      this.prisma.cashierRegisterSession.updateMany({
        where: {
          registerId: actor.registerId,
          restaurantId,
          endedAt: null,
        },
        data: { endedAt: now },
      }),
    ]);

    return closedAccount;
  }

  private buildAccountSummaryEmail(data: {
    restaurantName: string;
    registerName: string;
    openedAt: Date;
    closedAt: Date;
    openedBy: string;
    closedBy: string;
    orders: Array<{
      orderType: string;
      status: string;
      paymentStatus: string;
      totalAmount: Prisma.Decimal;
      returnedAmount: Prisma.Decimal;
      payments: Array<{ method: string; amount: Prisma.Decimal }>;
    }>;
    payments: Array<{ method: string; amount: Prisma.Decimal }>;
    refunds: Array<{ method: string; amount: Prisma.Decimal }>;
  }): string {
    let totalSales = new Prisma.Decimal(0);
    let totalRefunds = new Prisma.Decimal(0);
    let totalVoided = new Prisma.Decimal(0);
    let cashTotal = new Prisma.Decimal(0);
    let cardTotal = new Prisma.Decimal(0);
    let bankTotal = new Prisma.Decimal(0);
    let creditSales = new Prisma.Decimal(0);
    let paidCount = 0;
    let voidedCount = 0;
    let creditCount = 0;

    for (const order of data.orders) {
      if (order.status === OrderStatus.VOIDED) {
        voidedCount++;
        for (const p of order.payments) {
          totalVoided = totalVoided.add(
            new Prisma.Decimal(p.amount.toString()),
          );
        }
        continue;
      }
      if (
        (order.status === OrderStatus.CLOSED ||
          order.status === OrderStatus.OPEN) &&
        order.orderType === OrderType.SALE
      ) {
        if (order.paymentStatus === OrderPaymentStatus.CREDIT) {
          creditCount++;
          creditSales = creditSales.add(
            new Prisma.Decimal(order.totalAmount.toString()),
          );
        } else {
          paidCount++;
        }
        totalSales = totalSales.add(
          new Prisma.Decimal(order.totalAmount.toString()),
        );
      }
    }

    for (const p of data.payments) {
      const amt = new Prisma.Decimal(p.amount.toString());
      if (p.method === OrderPayMethod.CASH) cashTotal = cashTotal.add(amt);
      else if (p.method === OrderPayMethod.CARD) cardTotal = cardTotal.add(amt);
      else if (p.method === OrderPayMethod.BANK) bankTotal = bankTotal.add(amt);
    }

    for (const r of data.refunds) {
      const amt = new Prisma.Decimal(r.amount.toString());
      totalRefunds = totalRefunds.add(amt);
      if (r.method === OrderPayMethod.CASH) cashTotal = cashTotal.sub(amt);
      else if (r.method === OrderPayMethod.CARD) cardTotal = cardTotal.sub(amt);
      else if (r.method === OrderPayMethod.BANK) bankTotal = bankTotal.sub(amt);
    }

    const netReceived = totalSales.sub(totalRefunds).sub(creditSales);

    const fmt = (d: Prisma.Decimal) => Number(d).toFixed(2);
    const fmtDate = (dt: Date) =>
      dt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

    const sectionTitle = (title: string) =>
      `<h3 style="margin:0 0 10px;font-size:14px;border-bottom:2px solid #e2e8f0;padding-bottom:6px">${title}</h3>`;

    return `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;color:#1e293b;margin:0;padding:0;background:#f8fafc">
<div style="max-width:480px;margin:0 auto;background:#fff">
  <div style="background:#1e293b;color:#fff;padding:18px 20px">
    <h2 style="margin:0;font-size:17px">${data.restaurantName}</h2>
    <p style="margin:4px 0 0;font-size:13px;opacity:.8">Register Close Report — ${data.registerName}</p>
    <p style="margin:8px 0 0;font-size:12px;opacity:.7">Opened at ${fmtDate(data.openedAt)} by ${data.openedBy} &nbsp;•&nbsp; Closed at ${fmtDate(data.closedAt)} by ${data.closedBy}</p>
  </div>
  <div style="padding:16px 20px">

    ${sectionTitle('Summary')}
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px">
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Total Sales (gross)</td>
        <td style="padding:8px 12px;text-align:right;font-weight:600">${fmt(totalSales)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px">Refunds</td>
        <td style="padding:8px 12px;text-align:right;color:#ef4444">- ${fmt(totalRefunds)}</td>
      </tr>
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Credit Sales</td>
        <td style="padding:8px 12px;text-align:right;color:#f59e0b">${fmt(creditSales)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px">Voided Amount</td>
        <td style="padding:8px 12px;text-align:right;color:#ef4444">- ${fmt(totalVoided)}</td>
      </tr>
      <tr style="background:#dcfce7;font-weight:700">
        <td style="padding:10px 12px">Net Received</td>
        <td style="padding:10px 12px;text-align:right">${fmt(netReceived)}</td>
      </tr>
    </table>

    ${sectionTitle('Order Counts')}
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px">
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Paid Orders</td>
        <td style="padding:8px 12px;text-align:right">${paidCount}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px">Credit Orders</td>
        <td style="padding:8px 12px;text-align:right">${creditCount}</td>
      </tr>
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Voided Orders</td>
        <td style="padding:8px 12px;text-align:right">${voidedCount}</td>
      </tr>
    </table>

    ${sectionTitle('Payment Breakdown')}
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Cash</td>
        <td style="padding:8px 12px;text-align:right">${fmt(cashTotal)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px">Card</td>
        <td style="padding:8px 12px;text-align:right">${fmt(cardTotal)}</td>
      </tr>
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Bank Transfer</td>
        <td style="padding:8px 12px;text-align:right">${fmt(bankTotal)}</td>
      </tr>
    </table>
  </div>
  <div style="background:#f1f5f9;padding:12px 20px;font-size:11px;color:#94a3b8;text-align:center">
    This report was automatically generated by SnapServe when the register was closed.
  </div>
</div>
</body></html>`;
  }

  async getCurrentAccount(actor: AuthUser) {
    if (!actor.registerId) {
      throw new ForbiddenException('No register selected.');
    }
    const restaurantId = this.requireRestaurant(actor);

    const account = await this.prisma.registerAccount.findFirst({
      where: { registerId: actor.registerId, restaurantId, closedAt: null },
      include: {
        register: { select: { id: true, name: true } },
        openedBy: { select: { id: true, name: true } },
      },
    });
    if (!account) {
      throw new NotFoundException('No open account found for this register.');
    }

    const [totalOrders, salesSummary] = await Promise.all([
      this.prisma.order.count({
        where: {
          registerAccountId: account.id,
          orderType: OrderType.SALE,
        },
      }),
      this.prisma.order.aggregate({
        where: {
          registerAccountId: account.id,
          orderType: OrderType.SALE,
          status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
          paymentStatus: OrderPaymentStatus.PAID,
        },
        _sum: { totalAmount: true, returnedAmount: true },
        _count: { id: true },
      }),
    ]);

    const grossSales = salesSummary._sum.totalAmount ?? new Prisma.Decimal(0);
    const totalRefunds =
      salesSummary._sum.returnedAmount ?? new Prisma.Decimal(0);

    return {
      ...account,
      totalOrders,
      paidOrders: salesSummary._count.id,
      totalSales: Number(
        new Prisma.Decimal(grossSales).sub(totalRefunds).toFixed(2),
      ),
      totalRefunds: Number(new Prisma.Decimal(totalRefunds).toFixed(2)),
    };
  }

  async currentAccountPaymentSummary(actor: AuthUser) {
    if (!actor.registerId) {
      throw new ForbiddenException('No register selected.');
    }
    const restaurantId = this.requireRestaurant(actor);

    const account = await this.prisma.registerAccount.findFirst({
      where: { registerId: actor.registerId, restaurantId, closedAt: null },
      select: { id: true, openedAt: true, openingBalance: true },
    });
    if (!account) {
      throw new NotFoundException('No open account found for this register.');
    }

    const [
      closedOrders,
      voidedOrders,
      sessionPayments,
      sessionRefunds,
      sessionMovements,
      sessionExpenses,
      sessionPurchases,
      sessionPettyCash,
      sessionPurchaseRefunds,
    ] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          registerAccountId: account.id,
          orderType: OrderType.SALE,
          status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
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
          registerAccountId: account.id,
          orderType: OrderType.SALE,
          status: OrderStatus.VOIDED,
        },
        select: {
          totalAmount: true,
        },
      }),
      this.prisma.orderPayment.findMany({
        where: {
          registerAccountId: account.id,
          order: {
            status: { not: OrderStatus.VOIDED },
          },
        },
        select: {
          method: true,
          amount: true,
          creditSettlement: true,
        },
      }),
      this.prisma.orderRefund.findMany({
        where: {
          registerAccountId: account.id,
          order: {
            status: { not: OrderStatus.VOIDED },
          },
        },
        select: { method: true, amount: true },
      }),
      this.prisma.registerCashMovement.findMany({
        where: { registerAccountId: account.id },
        select: { type: true, amount: true },
      }),
      this.prisma.expense.findMany({
        where: { registerAccountId: account.id },
        select: { amount: true },
      }),
      this.prisma.purchasePayment.findMany({
        where: { registerAccountId: account.id },
        select: { amount: true },
      }),
      this.prisma.pettyCashEntry.findMany({
        where: {
          registerId: actor.registerId,
          createdAt: { gte: account.openedAt },
          type: 'REIMBURSEMENT',
        },
        select: { amount: true },
      }),
      // Cash the supplier handed back for returned purchase goods.
      this.prisma.purchaseReturn.findMany({
        where: {
          registerAccountId: account.id,
          status: PurchaseReturnStatus.ACTIVE,
          refundMethod: PurchaseSettlementMethod.CASH,
        },
        select: { refundAmount: true },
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
    let creditSettlementCash = new Prisma.Decimal(0);

    let cashInTotal = new Prisma.Decimal(0);
    let cashOutTotal = new Prisma.Decimal(0);
    let totalExpenses = new Prisma.Decimal(0);
    let totalPurchases = new Prisma.Decimal(0);
    let pettyCashReimbursement = new Prisma.Decimal(0);
    let purchaseRefundCash = new Prisma.Decimal(0);

    for (const order of closedOrders) {
      if (order.paymentStatus === OrderPaymentStatus.CREDIT) {
        const paid = order.payments.reduce(
          (s, p) => s.add(new Prisma.Decimal(p.amount.toString())),
          new Prisma.Decimal(0),
        );
        const outstanding = new Prisma.Decimal(order.totalAmount.toString())
          .sub(new Prisma.Decimal(order.returnedAmount.toString()))
          .sub(paid);
        creditSales = creditSales.add(
          outstanding.lt(0) ? new Prisma.Decimal(0) : outstanding,
        );
      }
    }

    for (const payment of sessionPayments) {
      const amount = new Prisma.Decimal(payment.amount.toString());
      paymentReceived = paymentReceived.add(amount);
      if (payment.method === OrderPayMethod.CASH) {
        cashPayment = cashPayment.add(amount);
      } else if (payment.method === OrderPayMethod.CARD) {
        cardPayment = cardPayment.add(amount);
      } else if (payment.method === OrderPayMethod.BANK) {
        bankTransfer = bankTransfer.add(amount);
      }

      if (isCreditSettlementPayment(payment)) {
        creditSettlement = creditSettlement.add(amount);
        if (payment.method === OrderPayMethod.CASH) {
          creditSettlementCash = creditSettlementCash.add(amount);
        }
      }
    }

    for (const refund of sessionRefunds) {
      const amount = new Prisma.Decimal(refund.amount.toString());
      totalRefunds = totalRefunds.add(amount);
      if (refund.method === OrderPayMethod.CASH) {
        cashPayment = cashPayment.sub(amount);
      } else if (refund.method === OrderPayMethod.CARD) {
        cardPayment = cardPayment.sub(amount);
      } else if (refund.method === OrderPayMethod.BANK) {
        bankTransfer = bankTransfer.sub(amount);
      }
    }

    for (const order of voidedOrders) {
      totalVoided = totalVoided.add(
        new Prisma.Decimal(order.totalAmount.toString()),
      );
    }

    for (const mov of sessionMovements || []) {
      const amount = new Prisma.Decimal(mov.amount.toString());
      if (mov.type === 'CASH_IN') cashInTotal = cashInTotal.add(amount);
      if (mov.type === 'CASH_OUT') cashOutTotal = cashOutTotal.add(amount);
    }

    for (const exp of sessionExpenses || []) {
      totalExpenses = totalExpenses.add(
        new Prisma.Decimal(exp.amount.toString()),
      );
    }

    for (const pur of sessionPurchases || []) {
      totalPurchases = totalPurchases.add(
        new Prisma.Decimal(pur.amount.toString()),
      );
    }

    for (const pc of sessionPettyCash || []) {
      pettyCashReimbursement = pettyCashReimbursement.add(
        new Prisma.Decimal(pc.amount.toString()),
      );
    }

    for (const refund of sessionPurchaseRefunds) {
      purchaseRefundCash = purchaseRefundCash.add(
        new Prisma.Decimal(refund.refundAmount.toString()),
      );
    }

    // We will recalculate paymentReceived below instead of using the raw aggregated sum

    const openingBalance = new Prisma.Decimal(
      account.openingBalance.toString(),
    );
    const expectedClosingBalance = openingBalance
      .add(cashPayment)
      .add(cashInTotal)
      .sub(cashOutTotal)
      .sub(totalExpenses)
      .sub(totalPurchases)
      .add(purchaseRefundCash)
      .sub(pettyCashReimbursement);

    // Subtract creditSettlementCash from cashPayment so it only represents standard cash sales in the UI
    cashPayment = cashPayment.sub(creditSettlementCash);

    // Ensure paymentReceived exactly matches the sum of Cash, Card, and Bank after all deductions
    const netPaymentReceived = cashPayment.add(cardPayment).add(bankTransfer);

    return {
      registerId: actor.registerId,
      registerAccountId: account.id,
      paymentReceived: Number(netPaymentReceived.toFixed(2)),
      totalRefunds: Number(totalRefunds.toFixed(2)),
      totalVoided: Number(totalVoided.toFixed(2)),
      cashPayment: Number(cashPayment.toFixed(2)),
      cardPayment: Number(cardPayment.toFixed(2)),
      bankTransfer: Number(bankTransfer.toFixed(2)),
      creditSales: Number(creditSales.toFixed(2)),
      creditSettlement: Number(creditSettlement.toFixed(2)),
      creditSettlementCash: Number(creditSettlementCash.toFixed(2)),
      openingBalance: Number(openingBalance.toFixed(2)),
      cashInTotal: Number(cashInTotal.toFixed(2)),
      cashOutTotal: Number(cashOutTotal.toFixed(2)),
      totalExpenses: Number(totalExpenses.toFixed(2)),
      totalPurchases: Number(totalPurchases.toFixed(2)),
      purchaseRefundCash: Number(purchaseRefundCash.toFixed(2)),
      pettyCashReimbursement: Number(pettyCashReimbursement.toFixed(2)),
      expectedClosingBalance: Number(expectedClosingBalance.toFixed(2)),
    };
  }

  async logCashMovement(actor: AuthUser, dto: CreateCashMovementDto) {
    if (!actor.registerId) {
      throw new ForbiddenException('No register selected.');
    }
    const restaurantId = this.requireRestaurant(actor);

    const account = await this.prisma.registerAccount.findFirst({
      where: { registerId: actor.registerId, restaurantId, closedAt: null },
      select: { id: true },
    });
    if (!account) {
      throw new NotFoundException('No open account found for this register.');
    }

    return this.prisma.registerCashMovement.create({
      data: {
        restaurantId,
        registerAccountId: account.id,
        type: dto.type,
        method: dto.method,
        amount: dto.amount,
        note: dto.note,
        createdByUserId: actor.sub,
      },
    });
  }

  async update(actor: AuthUser, id: string, dto: UpdateRegisterDto) {
    const restaurantId = this.requireRestaurant(actor);
    const exists = await this.prisma.register.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Register not found.');
    }

    try {
      return await this.prisma.register.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          isActive: dto.isActive,
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Register name already exists.');
      }
      throw error;
    }
  }
}
