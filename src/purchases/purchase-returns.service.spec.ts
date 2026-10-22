import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  Prisma,
  PurchasePaymentMethod,
  PurchasePaymentStatus,
  PurchaseReturnStatus,
  Role,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { PurchaseReturnsService } from './purchase-returns.service';

const D = (v: number | string) => new Prisma.Decimal(v);

type ReturnCreateArgs = {
  data: {
    totalValue: Prisma.Decimal;
    appliedToOutstanding: Prisma.Decimal;
    refundAmount: Prisma.Decimal;
    refundMethod: string | null;
    registerAccountId: string | null;
    lines: { create: { quantity: Prisma.Decimal; total: Prisma.Decimal }[] };
  };
};

describe('PurchaseReturnsService', () => {
  let service: PurchaseReturnsService;

  const actor: AuthUser = {
    sub: 'admin-1',
    role: Role.RESTAURANT_ADMIN,
    restaurantId: 'rest-1',
    registerId: null,
  };

  const prisma = {
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
    purchase: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
    purchaseReturn: {
      create: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    inventoryItem: {
      updateMany: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
    },
    inventoryMovement: { create: jest.fn() },
    registerAccount: { findFirst: jest.fn() },
  };

  /** 48 Cooldrinks at 200 each = 9,600. */
  const purchase = (overrides: Record<string, unknown> = {}) => ({
    id: 'p-1',
    receiveDate: new Date('2026-10-01T00:00:00.000Z'),
    paymentMethod: PurchasePaymentMethod.CREDIT,
    subTotal: D(9600),
    items: [
      {
        id: 'line-1',
        inventoryItemId: 'inv-1',
        itemName: 'Cooldrink',
        quantity: D(48),
        purchasePrice: D(200),
        total: D(9600),
      },
    ],
    payments: [] as { amount: Prisma.Decimal }[],
    returns: [] as unknown[],
    ...overrides,
  });

  const createdArgs = (): ReturnCreateArgs => {
    const calls = prisma.purchaseReturn.create.mock.calls as [
      ReturnCreateArgs,
    ][];
    return calls[0][0];
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.$queryRaw.mockResolvedValue([{ id: 'p-1' }]);
    prisma.inventoryItem.updateMany.mockResolvedValue({ count: 1 });
    prisma.purchaseReturn.create.mockImplementation((args: unknown) =>
      Promise.resolve(args),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PurchaseReturnsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(PurchaseReturnsService);
  });

  const returnOne = (quantity: number, extra: Record<string, unknown> = {}) =>
    service.create(actor, 'p-1', {
      lines: [{ purchaseItemId: 'line-1', quantity }],
      ...extra,
    });

  it('unpaid credit purchase: the whole return reduces what is owed', async () => {
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(purchase());

    await returnOne(18);

    const { data } = createdArgs();
    expect(data.totalValue.toString()).toBe('3600');
    expect(data.appliedToOutstanding.toString()).toBe('3600');
    expect(data.refundAmount.toString()).toBe('0');
    expect(data.refundMethod).toBeNull();
    expect(prisma.purchase.update).toHaveBeenCalledWith({
      where: { id: 'p-1' },
      data: { paymentStatus: PurchasePaymentStatus.CREDIT },
    });
  });

  it('partly paid: reduces what is owed first, refunds the excess', async () => {
    // owed = 9,600 - 8,000 = 1,600; returning 3,600 -> refund 2,000.
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(
      purchase({ payments: [{ amount: D(8000) }] }),
    );

    await returnOne(18, { refundMethod: 'BANK_TRANSFER' });

    const { data } = createdArgs();
    expect(data.appliedToOutstanding.toString()).toBe('1600');
    expect(data.refundAmount.toString()).toBe('2000');
    expect(data.refundMethod).toBe('BANK_TRANSFER');
    expect(prisma.purchase.update).toHaveBeenCalledWith({
      where: { id: 'p-1' },
      data: { paymentStatus: PurchasePaymentStatus.PAID },
    });
  });

  it('requires a refund method when money must come back', async () => {
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(
      purchase({ paymentMethod: PurchasePaymentMethod.CASH }),
    );

    await expect(returnOne(18)).rejects.toThrow(/cash or bank transfer/);
    expect(prisma.purchaseReturn.create).not.toHaveBeenCalled();
  });

  it('blocks a cash refund when the register is closed', async () => {
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(
      purchase({ paymentMethod: PurchasePaymentMethod.CASH }),
    );
    prisma.registerAccount.findFirst.mockResolvedValue(null);

    await expect(
      returnOne(18, { refundMethod: 'CASH', registerId: 'reg-1' }),
    ).rejects.toThrow(/register is closed/);
    expect(prisma.purchaseReturn.create).not.toHaveBeenCalled();
  });

  it('puts a cash refund into the open register session', async () => {
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(
      purchase({ paymentMethod: PurchasePaymentMethod.CASH }),
    );
    prisma.registerAccount.findFirst.mockResolvedValue({ id: 'acc-9' });

    await returnOne(18, { refundMethod: 'CASH', registerId: 'reg-1' });

    const { data } = createdArgs();
    expect(data.refundAmount.toString()).toBe('3600');
    expect(data.registerAccountId).toBe('acc-9');
  });

  it('rejects returning more than is left on the purchase line', async () => {
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(
      purchase({
        returns: [
          {
            status: PurchaseReturnStatus.ACTIVE,
            appliedToOutstanding: D(8000),
            lines: [
              { purchaseItemId: 'line-1', quantity: D(40), total: D(8000) },
            ],
          },
        ],
      }),
    );

    await expect(returnOne(9)).rejects.toThrow(/Only 8 of "Cooldrink"/);
  });

  it('rejects returning units that were already sold (not in stock)', async () => {
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(purchase());
    prisma.inventoryItem.updateMany.mockResolvedValue({ count: 0 });
    prisma.inventoryItem.findUnique.mockResolvedValue({
      name: 'Cooldrink',
      currentStock: D(5),
    });

    await expect(returnOne(18)).rejects.toThrow(
      /Only 5 of "Cooldrink" is in stock/,
    );
    expect(prisma.purchaseReturn.create).not.toHaveBeenCalled();
  });

  it('values the last units at the exact remainder of the line total', async () => {
    // 3 units for 100.000: 1 unit = 33.333, the last 2 must be 66.667.
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(
      purchase({
        subTotal: D(100),
        items: [
          {
            id: 'line-1',
            inventoryItemId: 'inv-1',
            itemName: 'Syrup',
            quantity: D(3),
            purchasePrice: D('33.333'),
            total: D(100),
          },
        ],
        returns: [
          {
            status: PurchaseReturnStatus.ACTIVE,
            appliedToOutstanding: D('33.333'),
            lines: [
              { purchaseItemId: 'line-1', quantity: D(1), total: D('33.333') },
            ],
          },
        ],
      }),
    );

    await returnOne(2);

    expect(createdArgs().data.totalValue.toString()).toBe('66.667');
  });

  it('rejects a return dated before the purchase was received', async () => {
    prisma.purchase.findUniqueOrThrow.mockResolvedValue(purchase());

    await expect(
      returnOne(1, { returnDate: '2026-09-01T00:00:00.000Z' }),
    ).rejects.toThrow(BadRequestException);
  });

  describe('cancel', () => {
    beforeEach(() => {
      prisma.purchaseReturn.findFirst.mockResolvedValue({ purchaseId: 'p-1' });
    });

    it('rejects cancelling twice', async () => {
      prisma.purchaseReturn.findUniqueOrThrow.mockResolvedValue({
        status: PurchaseReturnStatus.CANCELLED,
        lines: [],
      });

      await expect(service.cancel(actor, 'ret-1', {})).rejects.toThrow(
        ConflictException,
      );
    });

    it('blocks cancelling when its cash refund register session is closed', async () => {
      prisma.purchaseReturn.findUniqueOrThrow.mockResolvedValue({
        status: PurchaseReturnStatus.ACTIVE,
        refundMethod: 'CASH',
        refundAmount: D(3600),
        registerAccount: { closedAt: new Date() },
        lines: [],
      });

      await expect(service.cancel(actor, 'ret-1', {})).rejects.toThrow(
        /session that received this cash refund is closed/,
      );
      expect(prisma.inventoryItem.update).not.toHaveBeenCalled();
    });

    it('puts stock back and restores the credit balance', async () => {
      prisma.purchaseReturn.findUniqueOrThrow.mockResolvedValue({
        purchaseId: 'p-1',
        status: PurchaseReturnStatus.ACTIVE,
        refundMethod: null,
        refundAmount: D(0),
        registerAccount: null,
        lines: [{ inventoryItemId: 'inv-1', quantity: D(18) }],
      });
      prisma.purchase.findUniqueOrThrow.mockResolvedValue(
        purchase({ returns: [] }),
      );

      await service.cancel(actor, 'ret-1', { reason: 'mistake' });

      expect(prisma.inventoryItem.update).toHaveBeenCalledWith({
        where: { id: 'inv-1' },
        data: { currentStock: { increment: D(18) } },
      });
      expect(prisma.purchase.update).toHaveBeenCalledWith({
        where: { id: 'p-1' },
        data: { paymentStatus: PurchasePaymentStatus.CREDIT },
      });
    });
  });
});
