import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderAuditEventType,
  OrderStatus,
  OrderType,
  Prisma,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerEventDto } from './dto/create-customer-event.dto';
import { CreateCustomerDto } from './dto/create-customer.dto';

const EVENT_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const toDateOnlyString = (value: Date): string =>
  value.toISOString().slice(0, 10);

const parseEventDate = (value: string): Date => {
  const ymd = value.trim().slice(0, 10);
  if (!EVENT_DATE_ONLY.test(ymd)) {
    throw new BadRequestException('Event date must be YYYY-MM-DD.');
  }
  const [year, month, day] = ymd.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new BadRequestException('Invalid event date.');
  }
  return parsed;
};

const mapCustomerEvent = (event: {
  id: string;
  name: string;
  eventDate: Date;
  customerId: string;
  restaurantId: string;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  createdBy?: { id: string; name: string } | null;
}) => ({
  id: event.id,
  name: event.name,
  eventDate: toDateOnlyString(event.eventDate),
  customerId: event.customerId,
  restaurantId: event.restaurantId,
  createdByUserId: event.createdByUserId,
  createdBy: event.createdBy ?? null,
  createdAt: event.createdAt,
  updatedAt: event.updatedAt,
});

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

  async list(actor: AuthUser) {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }

    const customers = await this.prisma.customer.findMany({
      where: { restaurantId: actor.restaurantId },
      include: {
        events: {
          orderBy: { eventDate: 'asc' },
          select: {
            id: true,
            name: true,
            eventDate: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return customers.map((customer) => ({
      ...customer,
      events: customer.events.map((event) => ({
        id: event.id,
        name: event.name,
        eventDate: toDateOnlyString(event.eventDate),
      })),
    }));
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
        auditEvents: {
          where: { eventType: OrderAuditEventType.CREDIT_SETTLED },
          orderBy: { createdAt: 'asc' },
          select: { id: true, payload: true, createdAt: true },
        },
      },
      orderBy: { invoiceDate: 'desc' },
    });

    return orders.map((o) => {
      const settlementTimes = o.payments.map((p) => p.createdAt.getTime());
      const lastSettlementAt =
        settlementTimes.length > 0
          ? new Date(Math.max(...settlementTimes))
          : null;

      const creditSettlements = o.auditEvents.map((event) => {
        const payload =
          event.payload && typeof event.payload === 'object'
            ? (event.payload as Record<string, unknown>)
            : {};
        const amount = Number(payload.amount ?? 0);
        const matchedPayment = o.payments.find(
          (p) =>
            p.createdAt.getTime() === event.createdAt.getTime() &&
            Number(p.amount) === amount,
        );
        return {
          id: event.id,
          amount: Number.isFinite(amount) ? amount : 0,
          method: matchedPayment?.method ?? null,
          settledAt: event.createdAt,
        };
      });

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
        creditSettlements,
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

  async listEvents(actor: AuthUser, customerId: string) {
    const restaurantId = actor.restaurantId;
    if (!restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    const realCustomerId = await this.assertCustomerInRestaurant(
      customerId,
      restaurantId,
    );

    const events = await this.prisma.customerEvent.findMany({
      where: { customerId: realCustomerId, restaurantId },
      include: {
        createdBy: { select: { id: true, name: true } },
      },
      orderBy: [{ eventDate: 'asc' }, { createdAt: 'asc' }],
    });

    return events.map(mapCustomerEvent);
  }

  async createEvent(
    actor: AuthUser,
    customerId: string,
    dto: CreateCustomerEventDto,
  ) {
    const restaurantId = actor.restaurantId;
    if (!restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    const realCustomerId = await this.assertCustomerInRestaurant(
      customerId,
      restaurantId,
    );

    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('Event name is required.');
    }

    const event = await this.prisma.customerEvent.create({
      data: {
        name,
        eventDate: parseEventDate(dto.eventDate),
        customerId: realCustomerId,
        restaurantId,
        createdByUserId: actor.sub,
      },
      include: {
        createdBy: { select: { id: true, name: true } },
      },
    });

    return mapCustomerEvent(event);
  }

  async deleteEvent(actor: AuthUser, customerId: string, eventId: string) {
    const restaurantId = actor.restaurantId;
    if (!restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    const realCustomerId = await this.assertCustomerInRestaurant(
      customerId,
      restaurantId,
    );

    const event = await this.prisma.customerEvent.findFirst({
      where: { id: eventId, customerId: realCustomerId, restaurantId },
      select: { id: true },
    });
    if (!event) {
      throw new NotFoundException('Customer event not found.');
    }

    await this.prisma.customerEvent.delete({ where: { id: event.id } });
    return { id: event.id, deleted: true };
  }
}
