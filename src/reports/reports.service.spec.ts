import { Test, TestingModule } from '@nestjs/testing';
import { ReportsService } from './reports.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  Role,
  OrderPaymentStatus,
  OrderPayMethod,
  Prisma,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { ClosedRegistersReportQueryDto } from './dto/closed-registers-report-query.dto';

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
          // Cash payment for normal sale
          {
            method: OrderPayMethod.CASH,
            amount: new Prisma.Decimal('150.00'),
            order: { invoiceDate: new Date('2026-06-05T10:00:00.000Z') },
          },
          // Card payment (should not affect totalCashSales)
          {
            method: OrderPayMethod.CARD,
            amount: new Prisma.Decimal('75.00'),
            order: { invoiceDate: new Date('2026-06-05T11:00:00.000Z') },
          },
          // Credit settlement cash (invoice date prior to openedAt)
          {
            method: OrderPayMethod.CASH,
            amount: new Prisma.Decimal('50.00'),
            order: { invoiceDate: new Date('2026-06-04T12:00:00.000Z') },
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
    // Total Cash Sales: cashPayments(150 + 50) - cashRefunds(10) - creditSettlementCash(50) = 140
    // Credit Settlement Cash: 50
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
      totalCashSales: 140,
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
