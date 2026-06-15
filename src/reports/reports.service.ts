import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderPaymentStatus, OrderStatus, OrderType, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { SalesReportQueryDto } from './dto/sales-report-query.dto';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private decimalToNumber(value: Prisma.Decimal | number | null | undefined): number {
    return Number(new Prisma.Decimal(value ?? 0).toFixed(2));
  }

  private parseDateRange(startDate: string, endDate: string): { gte: Date; lte: Date } {
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    if (start > end) {
      throw new BadRequestException('startDate must be before or equal to endDate.');
    }

    return { gte: start, lte: end };
  }

  async getSalesReport(actor: AuthUser, query: SalesReportQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const register = await this.prisma.register.findFirst({
      where: { id: query.registerId, restaurantId },
      select: { id: true, name: true },
    });
    if (!register) {
      throw new NotFoundException('Register not found.');
    }

    const sales = await this.prisma.order.findMany({
      where: {
        restaurantId,
        registerId: query.registerId,
        orderType: OrderType.SALE,
        status: OrderStatus.CLOSED,
        invoiceDate: dateRange,
      },
      include: {
        lines: { include: { addons: true } },
        payments: true,
        extraCharges: true,
        placedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
        waiter: { select: { id: true, name: true } },
        customer: true,
        table: true,
      },
      orderBy: { invoiceDate: 'asc' },
    });

    let totalSales = new Prisma.Decimal(0);
    let totalRefunds = new Prisma.Decimal(0);
    let creditSales = new Prisma.Decimal(0);

    const items = sales.map((s) => {
      const extraChargeAmount = s.extraCharges.reduce(
        (sum, e) => sum.add(new Prisma.Decimal(e.amount.toString())),
        new Prisma.Decimal(0),
      );
      const discount = new Prisma.Decimal(
        s.billDiscountValue ? s.billDiscountValue.toString() : 0,
      );

      totalSales = totalSales.add(new Prisma.Decimal(s.totalAmount.toString()));
      totalRefunds = totalRefunds.add(new Prisma.Decimal(s.returnedAmount.toString()));
      if (s.paymentStatus === OrderPaymentStatus.CREDIT) {
        creditSales = creditSales.add(new Prisma.Decimal(s.totalAmount.toString()));
      }

      return {
        id: s.id,
        invoiceId: s.invoiceId,
        invoiceDate: s.invoiceDate,
        type: s.saleType,
        totalAmount: s.billTotal,
        discount,
        vatAmount: s.vatAmount,
        serviceCharge: s.serviceChargePercent,
        extraCharge: extraChargeAmount,
        netAmount: s.totalAmount,
        returnedAmount: s.returnedAmount,
        paymentStatus: s.paymentStatus,
        remarks: s.remarks,
        lines: s.lines,
        payments: s.payments,
        extraCharges: s.extraCharges,
        placedBy: s.placedBy,
        receivedBy: s.receivedBy,
        waiter: s.waiter,
        customer: s.customer,
        table: s.table,
      };
    });

    return {
      registerId: register.id,
      registerName: register.name,
      startDate: query.startDate,
      endDate: query.endDate,
      totalOrders: items.length,
      totalSales: this.decimalToNumber(totalSales),
      totalRefunds: this.decimalToNumber(totalRefunds),
      netSales: this.decimalToNumber(totalSales.sub(totalRefunds)),
      creditSales: this.decimalToNumber(creditSales),
      sales: items,
    };
  }
}
