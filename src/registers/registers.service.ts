import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderPayMethod, OrderPaymentStatus, OrderStatus, OrderType, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRegisterDto } from './dto/create-register.dto';
import { UpdateRegisterDto } from './dto/update-register.dto';

@Injectable()
export class RegistersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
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

    return this.prisma.registerAccount.update({
      where: { id: account.id },
      data: { closedAt: new Date(), closedByUserId: actor.sub },
      include: {
        register: { select: { id: true, name: true } },
        openedBy: { select: { id: true, name: true } },
        closedBy: { select: { id: true, name: true } },
      },
    });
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
