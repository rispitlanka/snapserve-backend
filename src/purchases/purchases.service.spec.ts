import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { Prisma, PurchasePaymentMethod, Role } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { PurchasesService } from './purchases.service';

type PurchaseItemCreateLine = {
  inventoryItemId: string;
  itemName: string;
  quantity: Prisma.Decimal;
  description?: string | null;
  purchasePrice: Prisma.Decimal;
  sellingPrice: Prisma.Decimal;
  total: Prisma.Decimal;
};

type PurchaseCreateDataWithItems = Omit<
  Prisma.PurchaseCreateArgs['data'],
  'subTotal' | 'items'
> & {
  subTotal: Prisma.Decimal;
  items: { create: PurchaseItemCreateLine[] };
};

describe('PurchasesService - money precision', () => {
  let service: PurchasesService;

  const mockActor: AuthUser = {
    sub: 'admin-1',
    role: Role.RESTAURANT_ADMIN,
    restaurantId: 'rest-1',
    registerId: null,
  };

  const mockPrismaService = {
    supplier: { findFirst: jest.fn() },
    inventoryItem: { findMany: jest.fn(), update: jest.fn() },
    purchase: {
      create: jest.fn(),
      delete: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      findFirstOrThrow: jest.fn(),
      update: jest.fn(),
    },
    purchasePayment: { create: jest.fn() },
    inventoryMovement: { create: jest.fn() },
    registerAccount: { findFirst: jest.fn() },
    purchaseDraft: {
      findFirst: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };

  // Interactive transactions receive the mock itself as the tx client.
  const runTransaction = (
    arg:
      | Prisma.PrismaPromise<unknown>[]
      | ((tx: typeof mockPrismaService) => Promise<unknown>),
  ) => (typeof arg === 'function' ? arg(mockPrismaService) : Promise.all(arg));

  beforeEach(async () => {
    mockPrismaService.$transaction.mockImplementation(runTransaction);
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
    let capturedData: PurchaseCreateDataWithItems | undefined;
    mockPrismaService.purchase.create.mockImplementation(
      (args: Prisma.PurchaseCreateArgs) => {
        capturedData = args.data as PurchaseCreateDataWithItems;
        const items = capturedData.items.create.map((line) => ({
          ...line,
          id: 'item-1',
          purchaseId: 'purchase-1',
          createdAt: new Date(),
        }));
        return Promise.resolve({
          id: 'purchase-1',
          restaurantId: 'rest-1',
          supplierId: capturedData.supplierId,
          receiveDate: capturedData.receiveDate,
          creditDueDate: capturedData.creditDueDate ?? null,
          notes: capturedData.notes ?? null,
          refNo: capturedData.refNo ?? null,
          paymentMethod: capturedData.paymentMethod,
          paymentStatus: capturedData.paymentStatus,
          restaurantAdminId: capturedData.restaurantAdminId,
          subTotal: capturedData.subTotal,
          items,
          payments: [],
          supplier: { id: 'supplier-1', name: 'Supplier' },
          restaurantAdmin: { id: 'admin-1', name: 'Admin' },
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      },
    );
    return (): PurchaseCreateDataWithItems => {
      if (!capturedData) {
        throw new Error('purchase.create was not called');
      }
      return capturedData;
    };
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

    const line = data.items.create[0];
    expect(line.quantity.toString()).toBe('0.152');
    expect(line.purchasePrice.toString()).toBe('0.244');
    expect(line.total.toString()).toBe('0.037');

    const paymentCall = mockPrismaService.purchasePayment.create.mock
      .calls[0] as [{ data: { amount: Prisma.Decimal } }];
    expect(paymentCall[0].data.amount.toString()).toBe('0.037');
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

    const line = data.items.create[0];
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
    mockPrismaService.purchaseDraft.deleteMany.mockResolvedValue({ count: 1 });

    await service.postDraft(mockActor, 'draft-1');
    expect(mockPrismaService.purchaseDraft.deleteMany).toHaveBeenCalledWith({
      where: { id: 'draft-1', restaurantId: 'rest-1' },
    });

    const data = getCreateData();
    const line = data.items.create[0];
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
  describe('atomic posting', () => {
    const cashPurchase = {
      supplierId: 'supplier-1',
      receiveDate: '2026-07-01T00:00:00.000Z',
      paymentMethod: PurchasePaymentMethod.CASH,
      subTotal: 100,
      items: [
        {
          inventoryItemId: 'inv-1',
          itemName: 'Cooldrink',
          quantity: 10,
          purchasePrice: 10,
          sellingPrice: 15,
          total: 100,
        },
      ],
    };

    it('runs purchase, payment and stock writes in one transaction', async () => {
      setupCommonMocks();
      captureCreateData();
      mockPrismaService.purchasePayment.create.mockResolvedValue({
        id: 'payment-1',
      });

      await service.create(mockActor, cashPurchase);

      expect(mockPrismaService.$transaction).toHaveBeenCalledTimes(1);
      expect(mockPrismaService.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        expect.anything(),
      );
      expect(mockPrismaService.purchasePayment.create).toHaveBeenCalled();
      expect(mockPrismaService.inventoryItem.update).toHaveBeenCalled();
    });

    it('fails without a compensating delete when a stock write fails', async () => {
      setupCommonMocks();
      captureCreateData();
      mockPrismaService.purchasePayment.create.mockResolvedValue({
        id: 'payment-1',
      });
      mockPrismaService.inventoryItem.update.mockRejectedValue(
        new Error('connection lost'),
      );

      await expect(service.create(mockActor, cashPurchase)).rejects.toThrow(
        'Nothing was saved',
      );
      expect(mockPrismaService.purchase.delete).not.toHaveBeenCalled();
    });

    it('rejects posting a draft that was already posted', async () => {
      setupCommonMocks();
      captureCreateData();
      mockPrismaService.purchaseDraft.findFirst.mockResolvedValue({
        id: 'draft-1',
        payload: cashPurchase,
      });
      mockPrismaService.purchaseDraft.deleteMany.mockResolvedValue({
        count: 0,
      });

      await expect(service.postDraft(mockActor, 'draft-1')).rejects.toThrow(
        ConflictException,
      );
      expect(mockPrismaService.purchase.create).not.toHaveBeenCalled();
    });
  });
  describe('credit settlement', () => {
    const creditPurchase = {
      id: 'purchase-1',
      paymentMethod: PurchasePaymentMethod.CREDIT,
      subTotal: new Prisma.Decimal(19000),
      payments: [{ amount: new Prisma.Decimal(11000) }],
      returns: [],
    };

    beforeEach(() => {
      mockPrismaService.$queryRaw.mockResolvedValue([{ id: 'purchase-1' }]);
      mockPrismaService.purchase.findUniqueOrThrow.mockResolvedValue(
        creditPurchase,
      );
      mockPrismaService.purchase.findFirstOrThrow.mockResolvedValue({
        ...creditPurchase,
        payments: [],
      });
    });

    it('rejects a cash settlement without a register', async () => {
      await expect(
        service.settleCredit(mockActor, 'purchase-1', {
          amount: 8000,
          method: 'CASH',
        }),
      ).rejects.toThrow(/Select the register/);
      expect(mockPrismaService.purchasePayment.create).not.toHaveBeenCalled();
    });

    it('rejects a cash settlement into a closed register', async () => {
      mockPrismaService.registerAccount.findFirst.mockResolvedValue(null);

      await expect(
        service.settleCredit(mockActor, 'purchase-1', {
          amount: 8000,
          method: 'CASH',
          registerId: 'reg-1',
        }),
      ).rejects.toThrow(/register is closed/);
      expect(mockPrismaService.purchasePayment.create).not.toHaveBeenCalled();
    });

    it('links a cash settlement to the open register session', async () => {
      mockPrismaService.registerAccount.findFirst.mockResolvedValue({
        id: 'acc-1',
      });

      await service.settleCredit(mockActor, 'purchase-1', {
        amount: 8000,
        method: 'CASH',
        registerId: 'reg-1',
      });

      expect(mockPrismaService.purchasePayment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          registerId: 'reg-1',
          registerAccountId: 'acc-1',
        }) as unknown,
      });
    });

    it('settles by bank transfer without needing a register', async () => {
      await service.settleCredit(mockActor, 'purchase-1', {
        amount: 8000,
        method: 'BANK_TRANSFER',
      });

      expect(
        mockPrismaService.registerAccount.findFirst,
      ).not.toHaveBeenCalled();
      expect(mockPrismaService.purchasePayment.create).toHaveBeenCalled();
    });
  });
});
