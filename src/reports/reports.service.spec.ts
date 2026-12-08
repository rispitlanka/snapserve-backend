import { Test, TestingModule } from '@nestjs/testing';
import { ReportsService } from './reports.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  Role,
  OrderPaymentStatus,
  OrderPayMethod,
  OrderStatus,
  OrderType,
  Prisma,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { ClosedRegistersReportQueryDto } from './dto/closed-registers-report-query.dto';

describe('ReportsService - getMenuSalesReport', () => {
  it('totals submitted and paid order lines for the selected menu category', async () => {
    const actor: AuthUser = {
      sub: 'user-admin',
      role: Role.RESTAURANT_ADMIN,
      restaurantId: 'rest-123',
      registerId: null,
    };
    const category = { id: 'category-1', name: 'Drinks', iconUrl: null };
    const menuItem = { id: 'menu-item-1', name: 'Tea', category };
    const invoiceDate = new Date('2026-06-05T12:00:00.000Z');
    const orderLine = {
      menuItemId: menuItem.id,
      variantName: 'Large',
      unitPrice: new Prisma.Decimal(100),
    };
    const findOrderLines = jest.fn().mockResolvedValue([
      {
        ...orderLine,
        quantity: new Prisma.Decimal(2),
        netAmount: new Prisma.Decimal(200),
        order: { id: 'pending-order', invoiceId: 'INV-001', invoiceDate },
      },
      {
        ...orderLine,
        quantity: new Prisma.Decimal(1),
        netAmount: new Prisma.Decimal(100),
        order: { id: 'paid-order', invoiceId: 'INV-002', invoiceDate },
      },
    ]);
    const service = new ReportsService({
      menuCategory: { findFirst: jest.fn().mockResolvedValue(category) },
      menuItem: { findMany: jest.fn().mockResolvedValue([menuItem]) },
      orderLine: { findMany: findOrderLines },
    } as unknown as PrismaService);

    const report = await service.getMenuSalesReport(actor, {
      categoryId: category.id,
      startDate: '2026-06-01',
      endDate: '2026-06-11',
    });

    expect(findOrderLines).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          menuItemId: { in: [menuItem.id] },
          order: {
            restaurantId: actor.restaurantId,
            orderType: OrderType.SALE,
            status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
            invoiceDate: { gte: expect.any(Date), lte: expect.any(Date) },
          },
        },
      }),
    );
    expect(report.items).toHaveLength(1);
    expect(report.items[0].quantitySold).toBe(3);
    expect(report.items[0].sales.map((line) => line.orderId)).toEqual([
      'pending-order',
      'paid-order',
    ]);
  });
});

describe('ReportsService - getClosedRegistersReport', () => {
  let service: ReportsService;

  const mockPrismaService = {
    registerAccount: {
      findMany: jest.fn(),
    },
    pettyCashEntry: {
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should calculate closed register accounts report correctly', async () => {
    const actor: AuthUser = {
      sub: 'user-admin',
      role: Role.RESTAURANT_ADMIN,
      restaurantId: 'rest-123',
      registerId: null,
    };

    const query: ClosedRegistersReportQueryDto = {
      registerId: 'reg-1',
      startDate: '2026-06-01',
      endDate: '2026-06-11',
    };

    const openedAt = new Date('2026-06-05T08:00:00.000Z');
    const closedAt = new Date('2026-06-05T17:00:00.000Z');

    const mockAccounts = [
      {
        id: 'acc-1',
        registerId: 'reg-1',
        register: { name: 'Main Register' },
        openedAt,
        closedAt,
        openedBy: { name: 'Cashier John' },
        closedBy: { name: 'Cashier John' },
        openingBalance: new Prisma.Decimal('100.00'),
        closingBalance: new Prisma.Decimal('220.00'),
        orders: [
          {
            paymentStatus: OrderPaymentStatus.CREDIT,
            totalAmount: new Prisma.Decimal('100.00'),
            returnedAmount: new Prisma.Decimal('0.00'),
            payments: [
              {
                method: OrderPayMethod.CASH,
                amount: new Prisma.Decimal('20.00'),
              },
            ],
          },
        ],
        payments: [
          // Cash payment for a normal sale
          {
            method: OrderPayMethod.CASH,
            amount: new Prisma.Decimal('150.00'),
            creditSettlement: false,
          },
          // Card payment (should not affect totalCashSales)
          {
            method: OrderPayMethod.CARD,
            amount: new Prisma.Decimal('75.00'),
            creditSettlement: false,
          },
          // Cash taken later on an older open bill. This is still a cash sale.
          {
            method: OrderPayMethod.CASH,
            amount: new Prisma.Decimal('25.00'),
            creditSettlement: false,
          },
          // Cash recorded by customer credit settlement.
          {
            method: OrderPayMethod.CASH,
            amount: new Prisma.Decimal('50.00'),
            creditSettlement: true,
          },
        ],
        refunds: [
          // Cash refund
          {
            method: OrderPayMethod.CASH,
            amount: new Prisma.Decimal('10.00'),
          },
        ],
        cashMovements: [
          { type: 'CASH_IN', amount: new Prisma.Decimal('30.00') },
          { type: 'CASH_OUT', amount: new Prisma.Decimal('15.00') },
        ],
        expenses: [{ amount: new Prisma.Decimal('25.00') }],
        purchasePayments: [{ amount: new Prisma.Decimal('40.00') }],
      },
    ];

    const mockPettyCash = [
      {
        registerId: 'reg-1',
        amount: new Prisma.Decimal('20.00'),
        createdAt: new Date('2026-06-05T12:00:00.000Z'),
      },
    ];

    mockPrismaService.registerAccount.findMany.mockResolvedValue(mockAccounts);
    mockPrismaService.pettyCashEntry.findMany.mockResolvedValue(mockPettyCash);

    const result = await service.getClosedRegistersReport(actor, query);

    expect(mockPrismaService.registerAccount.findMany).toHaveBeenCalled();
    expect(mockPrismaService.pettyCashEntry.findMany).toHaveBeenCalled();

    // Verify calculations:
    // Credit Sales: totalAmount(100) - returnedAmount(0) - paid(20) = 80
    // Total Cash Sales: cashPayments(150 + 25 + 50) - cashRefunds(10) - creditSettlementCash(50) = 165
    // Credit Settlement Cash: 50. The older unpaid bill (25) stays in cash sales.
    // Cash In: 30
    // Total Cash Purchases: 40
    // Total Cash Expenses: 25
    // Petty Cash Reimbursement: 20
    // Cash Out: 15
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      id: 'acc-1',
      registerId: 'reg-1',
      registerName: 'Main Register',
      openedAt,
      closedAt,
      openedByName: 'Cashier John',
      closedByName: 'Cashier John',
      openingBalance: 100,
      totalCashSales: 165,
      creditSettlementCash: 50,
      cashIn: 30,
      totalCashPurchases: 40,
      purchaseRefundCash: 0,
      totalCashExpenses: 25,
      pettyCash: 20,
      cashOut: 15,
      closingBalance: 220,
    });
  });
});
