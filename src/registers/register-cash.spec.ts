import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { OrderPayMethod, Prisma, Role } from '@prisma/client';
import { EmailService } from '../common/email/email.service';
import type { AuthUser } from '../common/types/auth-user.type';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  expectedRegisterCash,
  lockRegisterForCashPayment,
} from './register-cash';
import { RegistersService } from './registers.service';

const D = (v: number) => new Prisma.Decimal(v);

const account = {
  id: 'acct-1',
  registerId: 'reg-1',
  openedAt: new Date('2026-12-01T03:00:00Z'),
  openingBalance: D(5000),
};

/** One register session with a bit of everything that moves cash. */
const data = {
  payments: [
    { method: OrderPayMethod.CASH, amount: D(1200), creditSettlement: false },
    { method: OrderPayMethod.CARD, amount: D(800), creditSettlement: false },
    // Cash collected against an old credit bill: still cash in the drawer.
    { method: OrderPayMethod.CASH, amount: D(300), creditSettlement: true },
  ],
  refunds: [
    { method: OrderPayMethod.CASH, amount: D(100) },
    { method: OrderPayMethod.CARD, amount: D(50) },
  ],
  movements: [
    { type: 'CASH_IN', amount: D(1000) },
    { type: 'CASH_OUT', amount: D(400) },
  ],
  expenses: [{ amount: D(250) }, { amount: D(2000) }],
  purchases: [{ amount: D(700) }],
  petty: [{ amount: D(150) }],
  returns: [{ refundAmount: D(60) }],
};
// 5000 + (1200 + 300) − 100 + 1000 − 400 − 2250 − 700 + 60 − 150
const EXPECTED = '3960.00';

const sumOf = (rows: { amount: Prisma.Decimal }[]) => ({
  _sum: { amount: rows.reduce((s, r) => s.add(r.amount), D(0)) },
});
const byMethod =
  <T extends { method: OrderPayMethod; amount: Prisma.Decimal }>(rows: T[]) =>
  ({ where }: { where: { method?: OrderPayMethod } }) =>
    sumOf(rows.filter((r) => !where.method || r.method === where.method));

const makePrisma = () => ({
  registerAccount: { findFirst: jest.fn().mockResolvedValue(account) },
  order: { findMany: jest.fn().mockResolvedValue([]) },
  orderPayment: {
    findMany: jest.fn().mockResolvedValue(data.payments),
    aggregate: jest.fn(byMethod(data.payments)),
  },
  orderRefund: {
    findMany: jest.fn().mockResolvedValue(data.refunds),
    aggregate: jest.fn(byMethod(data.refunds)),
  },
  registerCashMovement: {
    findMany: jest.fn().mockResolvedValue(data.movements),
    aggregate: jest.fn(({ where }: { where: { type: string } }) =>
      sumOf(data.movements.filter((m) => m.type === where.type)),
    ),
  },
  expense: {
    findMany: jest.fn().mockResolvedValue(data.expenses),
    aggregate: jest.fn(() => sumOf(data.expenses)),
  },
  purchasePayment: {
    findMany: jest.fn().mockResolvedValue(data.purchases),
    aggregate: jest.fn(() => sumOf(data.purchases)),
  },
  pettyCashEntry: {
    findMany: jest.fn().mockResolvedValue(data.petty),
    aggregate: jest.fn(() => sumOf(data.petty)),
  },
  purchaseReturn: {
    findMany: jest.fn().mockResolvedValue(data.returns),
    aggregate: jest.fn(() => ({
      _sum: {
        refundAmount: data.returns.reduce(
          (s, r) => s.add(r.refundAmount),
          D(0),
        ),
      },
    })),
  },
  $queryRaw: jest.fn().mockResolvedValue([]),
});

describe('expectedRegisterCash', () => {
  it('matches the register close’s expected cash on the same data', async () => {
    const prisma = makePrisma();
    const moduleRef = await Test.createTestingModule({
      providers: [
        RegistersService,
        { provide: PrismaService, useValue: prisma },
        { provide: OrdersService, useValue: {} },
        { provide: EmailService, useValue: {} },
      ],
    }).compile();
    const registers = moduleRef.get(RegistersService);
    const cashier: AuthUser = {
      sub: 'cashier-1',
      role: Role.CASHIER,
      restaurantId: 'rest-1',
      registerId: 'reg-1',
    };

    const summary = await registers.currentAccountPaymentSummary(cashier);
    const helper = await expectedRegisterCash(prisma as never, account);

    expect(summary.expectedClosingBalance.toFixed(2)).toBe(EXPECTED);
    expect(helper.toFixed(2)).toBe(EXPECTED);
  });
});

describe('lockRegisterForCashPayment', () => {
  it('locks the open session and allows a payment the drawer covers', async () => {
    const prisma = makePrisma();
    prisma.registerAccount.findFirst.mockResolvedValue({
      ...account,
      register: { name: 'Front counter' },
    });
    const result = await lockRegisterForCashPayment(
      prisma as never,
      'rest-1',
      'reg-1',
      D(3960), // exactly what is in the drawer
    );
    expect(result).toMatchObject({
      id: 'acct-1',
      registerName: 'Front counter',
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.registerAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          restaurantId: 'rest-1',
          registerId: 'reg-1',
          closedAt: null,
          register: { isActive: true },
        },
      }),
    );
  });

  it('refuses more than the drawer holds, naming the register and both amounts', async () => {
    const prisma = makePrisma();
    prisma.registerAccount.findFirst.mockResolvedValue({
      ...account,
      register: { name: 'Front counter' },
    });
    const attempt = lockRegisterForCashPayment(
      prisma as never,
      'rest-1',
      'reg-1',
      D(30162.5),
    );
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow(
      'Front counter has only Rs. 3960.00 in the drawer, not enough for Rs. 30162.50',
    );
  });

  it('refuses a register with no open session', async () => {
    const prisma = makePrisma();
    prisma.registerAccount.findFirst.mockResolvedValue(null);
    await expect(
      lockRegisterForCashPayment(prisma as never, 'rest-1', 'reg-1', D(1)),
    ).rejects.toThrow('not open');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
