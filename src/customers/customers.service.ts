import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, OrderType, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerDto } from './dto/create-customer.dto';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthUser, dto: CreateCustomerDto) {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }

    try {
      return await this.prisma.customer.create({
        data: {
          name: dto.name,
          mobileNumber: dto.mobileNumber,
          restaurantId: actor.restaurantId,
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A customer with this mobile number already exists in this restaurant.',
        );
      }
      throw error;
    }
  }

  list(actor: AuthUser) {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }

    return this.prisma.customer.findMany({
      where: { restaurantId: actor.restaurantId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async assertCustomerInRestaurant(
    customerIdOrMobile: string,
    restaurantId: string,
  ): Promise<string> {
    const c = await this.prisma.customer.findFirst({
      where: {
        restaurantId,
        OR: [{ id: customerIdOrMobile }, { mobileNumber: customerIdOrMobile }],
      },
      select: { id: true },
    });
    if (!c) {
      throw new NotFoundException('Customer not found.');
    }
    return c.id;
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

  /** All completed sale orders for this customer (sales history). */
  async getSalesHistory(actor: AuthUser, customerId: string) {
    const restaurantId = actor.restaurantId;
    if (!restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    const realCustomerId = await this.assertCustomerInRestaurant(
      customerId,
      restaurantId,
    );

    const orders = await this.prisma.order.findMany({
      where: {
        restaurantId,
        customerId: realCustomerId,
        orderType: OrderType.SALE,
        status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
      },
      include: {
        lines: { include: { addons: true } },
        payments: { orderBy: { createdAt: 'asc' } },
        extraCharges: true,
        placedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
        register: true,
      },
      orderBy: { invoiceDate: 'desc' },
    });

    return orders.map((o) => {
      const settlementTimes = o.payments.map((p) => p.createdAt.getTime());
      const lastSettlementAt =
        settlementTimes.length > 0
          ? new Date(Math.max(...settlementTimes))
          : null;

      return {
        id: o.id,
        invoiceId: o.invoiceId,
        invoiceDate: o.invoiceDate,
        totalAmount: o.totalAmount,
        returnedAmount: o.returnedAmount,
        paymentStatus: o.paymentStatus,
        paidTotal: this.orderPaidTotal(o.payments),
        creditOutstanding: this.orderCreditOutstanding(o),
        lastSettlementAt,
        saleType: o.saleType,
        remarks: o.remarks,
        lines: o.lines,
        payments: o.payments.map((p) => ({
          id: p.id,
          method: p.method,
          amount: p.amount,
          settledAt: p.createdAt,
        })),
        extraCharges: o.extraCharges,
        placedBy: o.placedBy,
        receivedBy: o.receivedBy,
        register: o.register,
      };
    });
  }

  /** Credit invoices for this customer with remaining balance > 0. */
  async getCreditOutstanding(actor: AuthUser, customerId: string) {
    const restaurantId = actor.restaurantId;
    if (!restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    const realCustomerId = await this.assertCustomerInRestaurant(
      customerId,
      restaurantId,
    );

    const orders = await this.prisma.order.findMany({
      where: {
        restaurantId,
        customerId: realCustomerId,
        orderType: OrderType.SALE,
        status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
      },
      include: { payments: { orderBy: { createdAt: 'asc' } } },
      orderBy: { invoiceDate: 'asc' },
    });

    return orders
      .map((o) => {
        const outstanding = this.orderCreditOutstanding(o);
        const settlementTimes = o.payments.map((p) => p.createdAt.getTime());
        const lastSettlementAt =
          settlementTimes.length > 0
            ? new Date(Math.max(...settlementTimes))
            : null;

        return {
          orderId: o.id,
          invoiceId: o.invoiceId,
          invoiceDate: o.invoiceDate,
          totalAmount: o.totalAmount,
          returnedAmount: o.returnedAmount,
          paymentStatus: o.paymentStatus,
          paidTotal: this.orderPaidTotal(o.payments),
          creditOutstanding: outstanding,
          lastSettlementAt,
          payments: o.payments.map((p) => ({
            id: p.id,
            method: p.method,
            amount: p.amount,
            settledAt: p.createdAt,
          })),
        };
      })
      .filter((row) => row.creditOutstanding.gt(0));
  }

  async getLoyaltyPoints(actor: AuthUser, customerId: string) {
    const restaurantId = actor.restaurantId;
    if (!restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    const realCustomerId = await this.assertCustomerInRestaurant(
      customerId,
      restaurantId,
    );

    const customer = await this.prisma.customer.findFirst({
      where: { id: realCustomerId, restaurantId },
      select: { id: true, name: true, loyaltyPoints: true },
    });
    if (!customer) {
      throw new NotFoundException('Customer not found.');
    }

    const transactions = await this.prisma.customerLoyaltyTransaction.findMany({
      where: { customerId: realCustomerId, restaurantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        type: true,
        pointsDelta: true,
        description: true,
        orderId: true,
        createdAt: true,
      },
    });

    return {
      customerId: customer.id,
      customerName: customer.name,
      loyaltyPoints: customer.loyaltyPoints,
      transactions,
    };
  }
}
