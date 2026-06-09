import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderPayMethod, OrderPaymentStatus, OrderStatus, OrderType, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { EmailService } from '../common/email/email.service';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRegisterDto } from './dto/create-register.dto';
import { UpdateRegisterDto } from './dto/update-register.dto';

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
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAccountOrders(actor: AuthUser) {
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

    return this.ordersService.listByAccountId(account.id, restaurantId);
  }

  async closeAccount(actor: AuthUser) {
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

    const [closedAccount, restaurant, orders] = await Promise.all([
      this.prisma.registerAccount.update({
        where: { id: account.id },
        data: { closedAt: new Date(), closedByUserId: actor.sub },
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
          invoiceId: true,
          invoiceDate: true,
          saleType: true,
          orderType: true,
          status: true,
          paymentStatus: true,
          totalAmount: true,
          returnedAmount: true,
          payments: { select: { method: true, amount: true } },
        },
        orderBy: { invoiceDate: 'asc' },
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
      });

      this.emailService
        .sendMail(
          restaurant.email,
          `Register Closed – ${closedAccount.register?.name} | ${new Date().toLocaleDateString('en-GB')}`,
          html,
        )
        .catch(() => {});
    }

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
      invoiceId: string;
      invoiceDate: Date;
      saleType: string;
      orderType: string;
      status: string;
      paymentStatus: string;
      totalAmount: Prisma.Decimal;
      returnedAmount: Prisma.Decimal;
      payments: Array<{ method: string; amount: Prisma.Decimal }>;
    }>;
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
          totalVoided = totalVoided.add(new Prisma.Decimal(p.amount.toString()));
        }
        continue;
      }
      if (order.status === OrderStatus.CLOSED && order.orderType === OrderType.SALE) {
        if (order.paymentStatus === OrderPaymentStatus.CREDIT) {
          creditCount++;
          creditSales = creditSales.add(new Prisma.Decimal(order.totalAmount.toString()));
        } else {
          paidCount++;
        }
        totalSales = totalSales.add(new Prisma.Decimal(order.totalAmount.toString()));
        totalRefunds = totalRefunds.add(new Prisma.Decimal(order.returnedAmount.toString()));
        for (const p of order.payments) {
          const amt = new Prisma.Decimal(p.amount.toString());
          if (p.method === OrderPayMethod.CASH) cashTotal = cashTotal.add(amt);
          else if (p.method === OrderPayMethod.CARD) cardTotal = cardTotal.add(amt);
          else if (p.method === OrderPayMethod.BANK) bankTotal = bankTotal.add(amt);
        }
      }
    }

    const netReceived = totalSales.sub(totalRefunds).sub(creditSales);

    const fmt = (d: Prisma.Decimal) => Number(d).toFixed(2);
    const fmtDate = (dt: Date) =>
      dt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

    const orderRows = data.orders
      .map((o) => {
        const paid = o.payments.reduce(
          (s, p) => s + Number(p.amount),
          0,
        );
        const badge = (status: string) => {
          const colors: Record<string, string> = {
            CLOSED: '#22c55e', VOIDED: '#ef4444', OPEN: '#f59e0b',
            PAID: '#22c55e', CREDIT: '#f59e0b', PENDING: '#94a3b8',
          };
          return `<span style="background:${colors[status] ?? '#94a3b8'};color:#fff;padding:1px 6px;border-radius:3px;font-size:11px">${status}</span>`;
        };
        return `
          <tr style="border-bottom:1px solid #e2e8f0">
            <td style="padding:6px 8px">${o.invoiceId}</td>
            <td style="padding:6px 8px">${fmtDate(o.invoiceDate)}</td>
            <td style="padding:6px 8px">${o.saleType}</td>
            <td style="padding:6px 8px">${badge(o.status)}</td>
            <td style="padding:6px 8px">${badge(o.paymentStatus)}</td>
            <td style="padding:6px 8px;text-align:right">${Number(o.totalAmount).toFixed(2)}</td>
            <td style="padding:6px 8px;text-align:right">${Number(o.returnedAmount).toFixed(2)}</td>
            <td style="padding:6px 8px;text-align:right">${paid.toFixed(2)}</td>
          </tr>`;
      })
      .join('');

    return `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;color:#1e293b;margin:0;padding:0;background:#f8fafc">
<div style="max-width:800px;margin:24px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.1)">
  <div style="background:#1e293b;color:#fff;padding:20px 28px">
    <h2 style="margin:0;font-size:18px">${data.restaurantName}</h2>
    <p style="margin:4px 0 0;font-size:13px;opacity:.8">Register Close Report — ${data.registerName}</p>
  </div>
  <div style="padding:20px 28px">
    <table style="width:100%;margin-bottom:20px;font-size:13px">
      <tr>
        <td style="padding:4px 0;color:#64748b;width:160px">Register</td>
        <td style="padding:4px 0;font-weight:600">${data.registerName}</td>
        <td style="padding:4px 0;color:#64748b;width:160px">Opened by</td>
        <td style="padding:4px 0">${data.openedBy}</td>
      </tr>
      <tr>
        <td style="padding:4px 0;color:#64748b">Opened at</td>
        <td style="padding:4px 0">${fmtDate(data.openedAt)}</td>
        <td style="padding:4px 0;color:#64748b">Closed by</td>
        <td style="padding:4px 0">${data.closedBy}</td>
      </tr>
      <tr>
        <td style="padding:4px 0;color:#64748b">Closed at</td>
        <td style="padding:4px 0">${fmtDate(data.closedAt)}</td>
        <td></td><td></td>
      </tr>
    </table>

    <h3 style="margin:0 0 12px;font-size:14px;border-bottom:2px solid #e2e8f0;padding-bottom:6px">Summary</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:24px">
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Total Sales (gross)</td>
        <td style="padding:8px 12px;text-align:right;font-weight:600">${fmt(totalSales)}</td>
        <td style="padding:8px 12px">Paid Orders</td>
        <td style="padding:8px 12px;text-align:right">${paidCount}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px">Refunds</td>
        <td style="padding:8px 12px;text-align:right;color:#ef4444">- ${fmt(totalRefunds)}</td>
        <td style="padding:8px 12px">Credit Orders</td>
        <td style="padding:8px 12px;text-align:right">${creditCount}</td>
      </tr>
      <tr style="background:#f1f5f9">
        <td style="padding:8px 12px">Credit Sales</td>
        <td style="padding:8px 12px;text-align:right;color:#f59e0b">${fmt(creditSales)}</td>
        <td style="padding:8px 12px">Voided Orders</td>
        <td style="padding:8px 12px;text-align:right">${voidedCount}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px">Voided Amount</td>
        <td style="padding:8px 12px;text-align:right;color:#ef4444">- ${fmt(totalVoided)}</td>
        <td></td><td></td>
      </tr>
      <tr style="background:#dcfce7;font-weight:700">
        <td style="padding:10px 12px">Net Received</td>
        <td style="padding:10px 12px;text-align:right">${fmt(netReceived)}</td>
        <td></td><td></td>
      </tr>
    </table>

    <h3 style="margin:0 0 12px;font-size:14px;border-bottom:2px solid #e2e8f0;padding-bottom:6px">Payment Breakdown</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:24px">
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

    <h3 style="margin:0 0 12px;font-size:14px;border-bottom:2px solid #e2e8f0;padding-bottom:6px">Order Detail</h3>
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead>
        <tr style="background:#1e293b;color:#fff">
          <th style="padding:8px;text-align:left">Invoice</th>
          <th style="padding:8px;text-align:left">Date & Time</th>
          <th style="padding:8px;text-align:left">Type</th>
          <th style="padding:8px;text-align:left">Status</th>
          <th style="padding:8px;text-align:left">Payment</th>
          <th style="padding:8px;text-align:right">Total</th>
          <th style="padding:8px;text-align:right">Refund</th>
          <th style="padding:8px;text-align:right">Paid</th>
        </tr>
      </thead>
      <tbody>${orderRows}</tbody>
    </table>
  </div>
  <div style="background:#f1f5f9;padding:12px 28px;font-size:11px;color:#94a3b8;text-align:center">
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
          status: OrderStatus.CLOSED,
          paymentStatus: OrderPaymentStatus.PAID,
        },
        _sum: { totalAmount: true, returnedAmount: true },
        _count: { id: true },
      }),
    ]);

    const grossSales = salesSummary._sum.totalAmount ?? new Prisma.Decimal(0);
    const totalRefunds = salesSummary._sum.returnedAmount ?? new Prisma.Decimal(0);

    return {
      ...account,
      totalOrders,
      paidOrders: salesSummary._count.id,
      totalSales: Number(new Prisma.Decimal(grossSales).sub(totalRefunds).toFixed(2)),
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
      select: { id: true },
    });
    if (!account) {
      throw new NotFoundException('No open account found for this register.');
    }

    const [closedOrders, voidedOrders] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          registerAccountId: account.id,
          orderType: OrderType.SALE,
          status: OrderStatus.CLOSED,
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
          payments: { some: {} },
        },
        select: {
          payments: { select: { method: true, amount: true } },
        },
      }),
    ]);

    let cashPayment = new Prisma.Decimal(0);
    let cardPayment = new Prisma.Decimal(0);
    let bankTransfer = new Prisma.Decimal(0);
    let paymentReceived = new Prisma.Decimal(0);
    let totalRefunds = new Prisma.Decimal(0);
    let totalVoided = new Prisma.Decimal(0);
    let creditSales = new Prisma.Decimal(0);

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
      for (const payment of order.payments) {
        totalVoided = totalVoided.add(new Prisma.Decimal(payment.amount));
      }
    }

    const netPaymentReceived = paymentReceived.sub(totalRefunds).sub(totalVoided);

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
    };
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
