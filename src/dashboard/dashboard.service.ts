import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  OrderAuditEventType,
  OrderPayMethod,
  OrderPaymentStatus,
  OrderStatus,
  OrderType,
  Prisma,
  PurchasePaymentMethod,
  PurchaseReturnStatus,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { DashboardSummaryQueryDto } from './dto/dashboard-summary-query.dto';

@Injectable()
export class DashboardService {
  private readonly monthLabels = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];

  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private decimalToNumber(
    value: Prisma.Decimal | number | null | undefined,
  ): number {
    return Number(new Prisma.Decimal(value ?? 0).toFixed(2));
  }

  private orderPaidTotal(
    payments: { amount: Prisma.Decimal }[],
  ): Prisma.Decimal {
    return payments.reduce(
      (sum, p) => sum.add(new Prisma.Decimal(p.amount.toString())),
      new Prisma.Decimal(0),
    );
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

  private parseDateRange(
    startDate: string,
    endDate: string,
  ): { gte: Date; lte: Date } {
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    if (start > end) {
      throw new BadRequestException(
        'startDate must be before or equal to endDate.',
      );
    }

    return { gte: start, lte: end };
  }

  private enumerateMonthBuckets(
    startDate: string,
    endDate: string,
  ): Array<{ month: string; label: string; range: { gte: Date; lte: Date } }> {
    const overall = this.parseDateRange(startDate, endDate);
    const buckets: Array<{
      month: string;
      label: string;
      range: { gte: Date; lte: Date };
    }> = [];
    const cursor = new Date(
      overall.gte.getFullYear(),
      overall.gte.getMonth(),
      1,
    );

    while (cursor <= overall.lte) {
      const year = cursor.getFullYear();
      const monthIndex = cursor.getMonth();
      const monthStart = new Date(year, monthIndex, 1, 0, 0, 0, 0);
      const monthEnd = new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
      const gte = monthStart < overall.gte ? overall.gte : monthStart;
      const lte = monthEnd > overall.lte ? overall.lte : monthEnd;

      buckets.push({
        month: `${year}-${String(monthIndex + 1).padStart(2, '0')}`,
        label: this.monthLabels[monthIndex],
        range: { gte, lte },
      });

      cursor.setMonth(monthIndex + 1);
    }

    return buckets;
  }

  private dateWithinRange(
    date: Date,
    range: { gte: Date; lte: Date },
  ): boolean {
    const time = date.getTime();
    return time >= range.gte.getTime() && time <= range.lte.getTime();
  }

  private async buildMonthlySalesSummary(
    restaurantId: string,
    startDate: string,
    endDate: string,
  ) {
    const dateRange = this.parseDateRange(startDate, endDate);
    const monthBuckets = this.enumerateMonthBuckets(startDate, endDate);

    const orders = await this.prisma.order.findMany({
      where: {
        restaurantId,
        orderType: OrderType.SALE,
        status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
        invoiceDate: dateRange,
      },
      select: {
        invoiceDate: true,
        paymentStatus: true,
        totalAmount: true,
        returnedAmount: true,
        payments: { select: { method: true, amount: true } },
        refunds: { select: { method: true, amount: true } },
      },
    });

    return monthBuckets.map(({ month, label, range }) => {
      let cashPayment = new Prisma.Decimal(0);
      let cardPayment = new Prisma.Decimal(0);
      let bankTransfer = new Prisma.Decimal(0);
      let creditSales = new Prisma.Decimal(0);

      for (const order of orders) {
        if (!this.dateWithinRange(order.invoiceDate, range)) {
          continue;
        }

        if (order.paymentStatus === OrderPaymentStatus.CREDIT) {
          creditSales = creditSales.add(this.orderCreditOutstanding(order));
        }

        for (const payment of order.payments) {
          const amount = new Prisma.Decimal(payment.amount.toString());
          if (payment.method === OrderPayMethod.CASH) {
            cashPayment = cashPayment.add(amount);
          } else if (payment.method === OrderPayMethod.CARD) {
            cardPayment = cardPayment.add(amount);
          } else if (payment.method === OrderPayMethod.BANK) {
            bankTransfer = bankTransfer.add(amount);
          }
        }

        for (const refund of order.refunds) {
          const amount = new Prisma.Decimal(refund.amount.toString());
          if (refund.method === OrderPayMethod.CASH) {
            cashPayment = cashPayment.sub(amount);
          } else if (refund.method === OrderPayMethod.CARD) {
            cardPayment = cardPayment.sub(amount);
          } else if (refund.method === OrderPayMethod.BANK) {
            bankTransfer = bankTransfer.sub(amount);
          }
        }
      }

      const totalSales = cashPayment
        .add(cardPayment)
        .add(bankTransfer)
        .add(creditSales);

      return {
        month,
        label,
        cashPayment: this.decimalToNumber(cashPayment),
        cardPayment: this.decimalToNumber(cardPayment),
        bankTransfer: this.decimalToNumber(bankTransfer),
        creditSales: this.decimalToNumber(creditSales),
        totalSales: this.decimalToNumber(totalSales),
      };
    });
  }

  async getSummary(actor: AuthUser, query: DashboardSummaryQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const [
      salesAgg,
      expensesAgg,
      purchasesAgg,
      creditOrders,
      plSalesAgg,
      cashPurchasesAgg,
      creditSettledEvents,
      purchaseCreditSettlementAgg,
      monthlySalesSummary,
      purchaseReturnsAgg,
    ] = await Promise.all([
      this.prisma.order.aggregate({
        where: {
          restaurantId,
          orderType: OrderType.SALE,
          status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
          invoiceDate: dateRange,
        },
        _sum: { totalAmount: true, returnedAmount: true },
      }),
      this.prisma.expense.aggregate({
        where: { restaurantId, expenseDate: dateRange },
        _sum: { amount: true },
      }),
      this.prisma.purchase.aggregate({
        where: { restaurantId, receiveDate: dateRange },
        _sum: { subTotal: true },
      }),
      this.prisma.order.findMany({
        where: {
          restaurantId,
          orderType: OrderType.SALE,
          status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
          paymentStatus: OrderPaymentStatus.CREDIT,
          invoiceDate: dateRange,
        },
        select: {
          totalAmount: true,
          returnedAmount: true,
          payments: { select: { amount: true } },
        },
      }),
      this.prisma.order.aggregate({
        where: {
          restaurantId,
          orderType: OrderType.SALE,
          status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
          paymentStatus: {
            in: [OrderPaymentStatus.PAID, OrderPaymentStatus.CREDIT],
          },
          invoiceDate: dateRange,
        },
        _sum: { totalAmount: true, returnedAmount: true },
      }),
      this.prisma.purchase.aggregate({
        where: {
          restaurantId,
          receiveDate: dateRange,
          paymentMethod: PurchasePaymentMethod.CASH,
        },
        _sum: { subTotal: true },
      }),
      this.prisma.orderAuditEvent.findMany({
        where: {
          restaurantId,
          eventType: OrderAuditEventType.CREDIT_SETTLED,
          createdAt: dateRange,
        },
        select: { payload: true },
      }),
      this.prisma.purchasePayment.aggregate({
        where: {
          createdAt: dateRange,
          purchase: {
            restaurantId,
            paymentMethod: PurchasePaymentMethod.CREDIT,
          },
        },
        _sum: { amount: true },
      }),
      this.buildMonthlySalesSummary(
        restaurantId,
        query.startDate,
        query.endDate,
      ),
      // Purchase returns count on their return date.
      this.prisma.purchaseReturn.aggregate({
        where: {
          restaurantId,
          status: PurchaseReturnStatus.ACTIVE,
          returnDate: dateRange,
        },
        _sum: { totalValue: true, refundAmount: true },
      }),
    ]);

    const grossSales = new Prisma.Decimal(salesAgg._sum.totalAmount ?? 0);
    const totalRefunds = new Prisma.Decimal(salesAgg._sum.returnedAmount ?? 0);
    const totalSales = grossSales.sub(totalRefunds);

    const totalCreditFutureSettlement = creditOrders.reduce(
      (sum, order) => sum.add(this.orderCreditOutstanding(order)),
      new Prisma.Decimal(0),
    );

    const plGrossSales = new Prisma.Decimal(plSalesAgg._sum.totalAmount ?? 0);
    const plTotalRefunds = new Prisma.Decimal(
      plSalesAgg._sum.returnedAmount ?? 0,
    );
    const plTotalSales = plGrossSales.sub(plTotalRefunds);
    const totalExpenses = new Prisma.Decimal(expensesAgg._sum.amount ?? 0);
    const cashPurchases = new Prisma.Decimal(
      cashPurchasesAgg._sum.subTotal ?? 0,
    );
    const creditSettlement = creditSettledEvents.reduce((sum, event) => {
      const payload = event.payload as { amount?: number } | null;
      return sum.add(new Prisma.Decimal(payload?.amount ?? 0));
    }, new Prisma.Decimal(0));
    const purchaseCreditSettlement = new Prisma.Decimal(
      purchaseCreditSettlementAgg._sum.amount ?? 0,
    );
    const purchaseReturnsValue = new Prisma.Decimal(
      purchaseReturnsAgg._sum.totalValue ?? 0,
    );
    const purchaseRefunds = new Prisma.Decimal(
      purchaseReturnsAgg._sum.refundAmount ?? 0,
    );
    const netProfit = plTotalSales
      .add(creditSettlement)
      .sub(totalExpenses)
      .sub(cashPurchases)
      .sub(purchaseCreditSettlement)
      .add(purchaseRefunds);
    const totalPurchases = new Prisma.Decimal(
      purchasesAgg._sum.subTotal ?? 0,
    ).sub(purchaseReturnsValue);

    return {
      startDate: query.startDate,
      endDate: query.endDate,
      totalSales: this.decimalToNumber(totalSales),
      totalExpenses: this.decimalToNumber(expensesAgg._sum.amount),
      totalPurchases: this.decimalToNumber(totalPurchases),
      purchaseReturns: this.decimalToNumber(purchaseReturnsValue),
      totalCreditFutureSettlement: this.decimalToNumber(
        totalCreditFutureSettlement,
      ),
      netProfit: this.decimalToNumber(netProfit),
      monthlySalesSummary,
    };
  }

  async getPaymentSummary(actor: AuthUser, query: DashboardSummaryQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const [closedOrders, voidedOrders, creditSettlementPayments] =
      await Promise.all([
        this.prisma.order.findMany({
          where: {
            restaurantId,
            orderType: OrderType.SALE,
            status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
            invoiceDate: dateRange,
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
            invoiceDate: dateRange,
          },
          select: {
            totalAmount: true,
          },
        }),
        this.prisma.orderPayment.findMany({
          where: {
            createdAt: dateRange,
            order: {
              restaurantId,
              invoiceDate: { lt: dateRange.gte },
              status: { not: OrderStatus.VOIDED },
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
        creditSales = creditSales.add(this.orderCreditOutstanding(order));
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
      startDate: query.startDate,
      endDate: query.endDate,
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
}
