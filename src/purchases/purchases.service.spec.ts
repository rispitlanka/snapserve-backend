import { Test, TestingModule } from '@nestjs/testing';
import {
  Prisma,
  PurchasePaymentMethod,
  Role,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PurchasesService } from './purchases.service';

describe('PurchasesService - money precision', () => {
  let service: PurchasesService;

  const mockActor = {
    sub: 'admin-1',
    name: 'Admin',
    role: Role.RESTAURANT_ADMIN,
    restaurantId: 'rest-1',
  };

  const mockPrismaService = {
    supplier: { findFirst: jest.fn() },
    inventoryItem: { findMany: jest.fn(), update: jest.fn() },
    purchase: { create: jest.fn(), delete: jest.fn() },
    purchasePayment: { create: jest.fn() },
    inventoryMovement: { create: jest.fn() },
    registerAccount: { findFirst: jest.fn() },
    purchaseDraft: {
      findFirst: jest.fn(),
      delete: jest.fn(),
    },
    $transaction: jest.fn((promises) => Promise.all(promises)),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PurchasesService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<PurchasesService>(PurchasesService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  function setupCommonMocks() {
    mockPrismaService.supplier.findFirst.mockResolvedValue({
      id: 'supplier-1',
      restaurantId: 'rest-1',
    });
    mockPrismaService.inventoryItem.findMany.mockResolvedValue([
      { id: 'inv-1' },
    ]);
    mockPrismaService.inventoryItem.update.mockResolvedValue({});
    mockPrismaService.inventoryMovement.create.mockResolvedValue({});
  }

  function captureCreateData() {
    let capturedData: unknown;
    mockPrismaService.purchase.create.mockImplementation(({ data }) => {
      capturedData = data;
      const items = data.items.create.map((line: Record<string, unknown>) => ({
        ...line,
        id: 'item-1',
        purchaseId: 'purchase-1',
        createdAt: new Date(),
      }));
      return Promise.resolve({
        id: 'purchase-1',
        restaurantId: 'rest-1',
        supplierId: data.supplierId,
        receiveDate: data.receiveDate,
        creditDueDate: data.creditDueDate ?? null,
        notes: data.notes ?? null,
        refNo: data.refNo ?? null,
        paymentMethod: data.paymentMethod,
        paymentStatus: data.paymentStatus,
        restaurantAdminId: data.restaurantAdminId,
        subTotal: data.subTotal,
        items,
        payments: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
    return () => capturedData as Record<string, unknown>;
  }

  it('stores 3-decimal money fields for fractional qty × unit price', async () => {
    setupCommonMocks();
    const getCreateData = captureCreateData();
    mockPrismaService.purchasePayment.create.mockResolvedValue({
      id: 'payment-1',
      amount: new Prisma.Decimal('0.037'),
    });

    await service.create(mockActor, {
      supplierId: 'supplier-1',
      receiveDate: '2026-07-01T00:00:00.000Z',
      paymentMethod: PurchasePaymentMethod.CASH,
      subTotal: 0.037,
      items: [
        {
          inventoryItemId: 'inv-1',
          itemName: 'Spice mix',
          quantity: 0.152,
          purchasePrice: 0.244,
          sellingPrice: 0.3,
          total: 0.037,
        },
      ],
    });

    const data = getCreateData();
    expect(data.subTotal.toString()).toBe('0.037');

    const line = (data.items as { create: Record<string, Prisma.Decimal>[] })
      .create[0];
    expect(line.quantity.toString()).toBe('0.152');
    expect(line.purchasePrice.toString()).toBe('0.244');
    expect(line.total.toString()).toBe('0.037');

    const paymentData = mockPrismaService.purchasePayment.create.mock
      .calls[0][0].data;
    expect(paymentData.amount.toString()).toBe('0.037');
  });

  it('stores whole-number purchases with 3-decimal precision unchanged', async () => {
    setupCommonMocks();
    const getCreateData = captureCreateData();
    mockPrismaService.purchasePayment.create.mockResolvedValue({
      id: 'payment-1',
      amount: new Prisma.Decimal('11520'),
    });

    await service.create(mockActor, {
      supplierId: 'supplier-1',
      receiveDate: '2026-07-01T00:00:00.000Z',
      paymentMethod: PurchasePaymentMethod.CASH,
      subTotal: 11520,
      items: [
        {
          inventoryItemId: 'inv-1',
          itemName: 'Bulk item',
          quantity: 96,
          purchasePrice: 120,
          sellingPrice: 150,
          total: 11520,
        },
      ],
    });

    const data = getCreateData();
    expect(data.subTotal.toString()).toBe('11520');

    const line = (data.items as { create: Record<string, Prisma.Decimal>[] })
      .create[0];
    expect(line.quantity.toString()).toBe('96');
    expect(line.purchasePrice.toString()).toBe('120');
    expect(line.total.toString()).toBe('11520');
  });

  it('posts a draft payload with 3-decimal money fields', async () => {
    setupCommonMocks();
    const getCreateData = captureCreateData();
    mockPrismaService.purchasePayment.create.mockResolvedValue({
      id: 'payment-1',
      amount: new Prisma.Decimal('0.037'),
    });

    const draftPayload = {
      supplierId: 'supplier-1',
      receiveDate: '2026-07-01T00:00:00.000Z',
      paymentMethod: PurchasePaymentMethod.CASH,
      subTotal: 0.037,
      items: [
        {
          inventoryItemId: 'inv-1',
          itemName: 'Spice mix',
          quantity: 0.152,
          purchasePrice: 0.244,
          sellingPrice: 0.3,
          total: 0.037,
        },
      ],
    };

    mockPrismaService.purchaseDraft.findFirst.mockResolvedValue({
      id: 'draft-1',
      payload: draftPayload,
    });
    mockPrismaService.purchaseDraft.delete.mockResolvedValue({});

    await service.postDraft(mockActor, 'draft-1');

    const data = getCreateData();
    const line = (data.items as { create: Record<string, Prisma.Decimal>[] })
      .create[0];
    expect(line.purchasePrice.toString()).toBe('0.244');
    expect(line.total.toString()).toBe('0.037');
    expect(data.subTotal.toString()).toBe('0.037');
  });

  it('rejects subTotal that does not match line totals within tolerance', async () => {
    setupCommonMocks();

    await expect(
      service.create(mockActor, {
        supplierId: 'supplier-1',
        receiveDate: '2026-07-01T00:00:00.000Z',
        paymentMethod: PurchasePaymentMethod.CASH,
        subTotal: 0.04,
        items: [
          {
            inventoryItemId: 'inv-1',
            itemName: 'Spice mix',
            quantity: 0.152,
            purchasePrice: 0.244,
            sellingPrice: 0.3,
            total: 0.037,
          },
        ],
      }),
    ).rejects.toThrow('subTotal must equal the sum of all line totals');
  });
});
