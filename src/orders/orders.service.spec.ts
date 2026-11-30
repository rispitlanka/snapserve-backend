import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { OrdersService } from './orders.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  Role,
  MenuType,
  OrderPaymentStatus,
  OrderStatus,
  InventoryMovementKind,
} from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';

function lastMockCallFirstArg(mockFn: {
  mock: { calls: ReadonlyArray<ReadonlyArray<unknown>> };
}): unknown {
  return mockFn.mock.calls.at(-1)?.[0];
}

describe('OrdersService - Variant-Specific Ingredients', () => {
  let service: OrdersService;

  const mockPrismaService = {
    register: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    registerAccount: {
      findFirst: jest.fn(),
    },
    user: {
      findFirst: jest.fn(),
    },
    restaurant: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    order: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    menuItem: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    menuItemAddon: {
      findMany: jest.fn(),
    },
    inventoryItem: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
    inventoryMovement: {
      create: jest.fn(),
      createMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    customer: {
      findFirst: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(),
    },
    diningTable: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    orderPayment: {
      deleteMany: jest.fn(),
    },
    orderRefund: {
      deleteMany: jest.fn(),
    },
    customerLoyaltyTransaction: {
      create: jest.fn(),
    },
    orderAuditEvent: {
      create: jest.fn(),
    },
    publicOrder: {
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  mockPrismaService.$transaction.mockImplementation((arg: unknown) => {
    if (typeof arg === 'function') {
      return (arg as (tx: typeof mockPrismaService) => unknown)(
        mockPrismaService,
      );
    }
    return Promise.all(arg as Promise<unknown>[]);
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<OrdersService>(OrdersService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should deduct both base ingredients and variant ingredients when variantId matches by global variantId', async () => {
    const mockActor = {
      sub: 'user-123',
      name: 'Cashier John',
      role: Role.CASHIER,
      restaurantId: 'rest-123',
      registerId: 'reg-456',
    };

    const mockDto = {
      restaurantId: 'rest-123',
      saleType: MenuType.TAKE_AWAY,
      paymentStatus: OrderPaymentStatus.PAID,
      billTotal: 10.0,
      totalAmount: 10.0,
      vatAmount: 0.0,
      serviceChargePercent: 0.0,
      items: [
        {
          id: 'menu-item-1',
          name: 'Burger',
          price: 10.0,
          quantity: 2,
          discount: 0,
          netAmount: 20.0,
          variantId: 'variant-cheese-foreign-key',
          variantName: 'Double Cheese',
          addons: [],
        },
      ],
      payments: [],
      extraCharges: [],
      customerName: 'Customer A',
      customerMobile: '1234567890',
    };

    // Mocks for validation
    mockPrismaService.register.findUnique.mockResolvedValue({
      id: 'reg-456',
      restaurantId: 'rest-123',
      occupiedBySession: {
        cashierUserId: 'user-123',
        endedAt: null,
      },
    });
    mockPrismaService.registerAccount.findFirst.mockResolvedValue({
      id: 'reg-acc-1',
    });
    mockPrismaService.user.findFirst.mockResolvedValue({ id: 'user-123' });
    mockPrismaService.restaurant.findUnique.mockResolvedValue({
      loyaltyEnabled: false,
      loyaltyMargin: 0,
      loyaltyPercentage: 0,
    });
    mockPrismaService.restaurant.update.mockResolvedValue({
      invoiceSequence: 100,
    });

    // Mock MenuItem with variant-specific ingredients matching by variantId (foreign key)
    mockPrismaService.menuItem.findMany.mockResolvedValue([
      {
        id: 'menu-item-1',
        name: 'Burger',
        ingredients: [
          {
            inventoryItemId: 'ing-bun',
            quantity: new Prisma.Decimal('1.0000'),
          },
        ],
        variants: [
          {
            id: 'miv-cheese-primary-key',
            variantId: 'variant-cheese-foreign-key',
            ingredients: [
              {
                inventoryItemId: 'ing-cheese',
                quantity: new Prisma.Decimal('2.0000'),
              },
            ],
          },
        ],
      },
    ]);

    // Mock inventory check
    mockPrismaService.inventoryItem.findMany.mockResolvedValue([
      {
        id: 'ing-bun',
        name: 'Bun',
        currentStock: new Prisma.Decimal('10.0000'),
      },
      {
        id: 'ing-cheese',
        name: 'Cheese',
        currentStock: new Prisma.Decimal('10.0000'),
      },
    ]);

    // Mock order creation result
    const createdOrder = {
      id: 'order-123',
      invoiceId: 'INV-000100',
      totalAmount: new Prisma.Decimal('20.00'),
    };
    mockPrismaService.order.create.mockResolvedValue(createdOrder);
    mockPrismaService.orderAuditEvent.create.mockResolvedValue({});

    // Call service create
    await service.create(mockActor, mockDto);

    // Verify inventory decrement updates
    expect(mockPrismaService.inventoryItem.update).toHaveBeenCalledWith({
      where: { id: 'ing-bun' },
      data: { currentStock: { decrement: new Prisma.Decimal('2.0000') } },
    });

    expect(mockPrismaService.inventoryItem.update).toHaveBeenCalledWith({
      where: { id: 'ing-cheese' },
      data: { currentStock: { decrement: new Prisma.Decimal('4.0000') } },
    });
  });

  it('rejects an order line that omits the size when the menu item has sizes', async () => {
    const mockActor = {
      sub: 'user-123',
      name: 'Cashier John',
      role: Role.CASHIER,
      restaurantId: 'rest-123',
      registerId: 'reg-456',
    };
    mockPrismaService.register.findUnique.mockResolvedValue({
      id: 'reg-456',
      restaurantId: 'rest-123',
      occupiedBySession: { cashierUserId: 'user-123', endedAt: null },
    });
    mockPrismaService.registerAccount.findFirst.mockResolvedValue({
      id: 'reg-acc-1',
    });
    mockPrismaService.user.findFirst.mockResolvedValue({ id: 'user-123' });
    mockPrismaService.restaurant.findUnique.mockResolvedValue({
      loyaltyEnabled: false,
      loyaltyMargin: 0,
      loyaltyPercentage: 0,
    });
    mockPrismaService.menuItem.findMany.mockResolvedValue([
      {
        id: 'menu-item-1',
        name: 'Pepsi',
        ingredients: [],
        variants: [
          {
            id: 'pepsi-medium',
            variantId: 'size-medium',
            variant: { name: 'Medium' },
            ingredients: [],
          },
          {
            id: 'pepsi-15l',
            variantId: 'size-15l',
            variant: { name: '1.5 L' },
            ingredients: [],
          },
        ],
      },
    ]);

    await expect(
      service.create(mockActor, {
        saleType: MenuType.TAKE_AWAY,
        paymentStatus: OrderPaymentStatus.PAID,
        billTotal: 10,
        totalAmount: 10,
        vatAmount: 0,
        serviceChargePercent: 0,
        items: [
          {
            id: 'menu-item-1',
            name: 'Pepsi',
            price: 10,
            quantity: 12,
            discount: 0,
            netAmount: 120,
            variantId: '',
            variantName: '',
            addons: [],
          },
        ],
        payments: [],
        extraCharges: [],
        customerName: 'Customer A',
        customerMobile: '1234567890',
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'Pepsi requires a size (Medium, 1.5 L). Select a size before saving the order.',
      ),
    );
    expect(mockPrismaService.order.create).not.toHaveBeenCalled();
  });

  it('should deduct both base ingredients and variant ingredients when variantId matches by MenuItemVariant primary key id (sent by POS)', async () => {
    const mockActor = {
      sub: 'user-123',
      name: 'Cashier John',
      role: Role.CASHIER,
      restaurantId: 'rest-123',
      registerId: 'reg-456',
    };

    const mockDto = {
      restaurantId: 'rest-123',
      saleType: MenuType.TAKE_AWAY,
      paymentStatus: OrderPaymentStatus.PAID,
      billTotal: 10.0,
      totalAmount: 10.0,
      vatAmount: 0.0,
      serviceChargePercent: 0.0,
      items: [
        {
          id: 'menu-item-1',
          name: 'Burger',
          price: 10.0,
          quantity: 2,
          discount: 0,
          netAmount: 20.0,
          variantId: 'miv-cheese-primary-key', // What POS sends
          variantName: 'Double Cheese',
          addons: [],
        },
      ],
      payments: [],
      extraCharges: [],
      customerName: 'Customer A',
      customerMobile: '1234567890',
    };

    // Mocks for validation
    mockPrismaService.register.findUnique.mockResolvedValue({
      id: 'reg-456',
      restaurantId: 'rest-123',
      occupiedBySession: {
        cashierUserId: 'user-123',
        endedAt: null,
      },
    });
    mockPrismaService.registerAccount.findFirst.mockResolvedValue({
      id: 'reg-acc-1',
    });
    mockPrismaService.user.findFirst.mockResolvedValue({ id: 'user-123' });
    mockPrismaService.restaurant.findUnique.mockResolvedValue({
      loyaltyEnabled: false,
      loyaltyMargin: 0,
      loyaltyPercentage: 0,
    });
    mockPrismaService.restaurant.update.mockResolvedValue({
      invoiceSequence: 100,
    });

    // Mock MenuItem with variant-specific ingredients matching by primary key id
    mockPrismaService.menuItem.findMany.mockResolvedValue([
      {
        id: 'menu-item-1',
        name: 'Burger',
        ingredients: [
          {
            inventoryItemId: 'ing-bun',
            quantity: new Prisma.Decimal('1.0000'),
          },
        ],
        variants: [
          {
            id: 'miv-cheese-primary-key',
            variantId: 'variant-cheese-foreign-key',
            ingredients: [
              {
                inventoryItemId: 'ing-cheese',
                quantity: new Prisma.Decimal('2.0000'),
              },
            ],
          },
        ],
      },
    ]);

    // Mock inventory check
    mockPrismaService.inventoryItem.findMany.mockResolvedValue([
      {
        id: 'ing-bun',
        name: 'Bun',
        currentStock: new Prisma.Decimal('10.0000'),
      },
      {
        id: 'ing-cheese',
        name: 'Cheese',
        currentStock: new Prisma.Decimal('10.0000'),
      },
    ]);

    // Mock order creation result
    const createdOrder = {
      id: 'order-123',
      invoiceId: 'INV-000100',
      totalAmount: new Prisma.Decimal('20.00'),
    };
    mockPrismaService.order.create.mockResolvedValue(createdOrder);
    mockPrismaService.orderAuditEvent.create.mockResolvedValue({});

    // Call service create
    await service.create(mockActor, mockDto);

    // Verify inventory decrement updates
    expect(mockPrismaService.inventoryItem.update).toHaveBeenCalledWith({
      where: { id: 'ing-bun' },
      data: { currentStock: { decrement: new Prisma.Decimal('2.0000') } },
    });

    expect(mockPrismaService.inventoryItem.update).toHaveBeenCalledWith({
      where: { id: 'ing-cheese' },
      data: { currentStock: { decrement: new Prisma.Decimal('4.0000') } },
    });
  });

  describe('create - validation', () => {
    it('should successfully create a TAKE_AWAY order without customerName/customerMobile', async () => {
      const mockActor = {
        sub: 'user-123',
        name: 'Cashier John',
        role: Role.CASHIER,
        restaurantId: 'rest-123',
        registerId: 'reg-456',
      };

      const mockDto = {
        restaurantId: 'rest-123',
        saleType: MenuType.TAKE_AWAY,
        paymentStatus: OrderPaymentStatus.PAID,
        billTotal: 10.0,
        totalAmount: 10.0,
        vatAmount: 0.0,
        serviceChargePercent: 0.0,
        items: [],
        payments: [],
        extraCharges: [],
      };

      mockPrismaService.register.findUnique.mockResolvedValue({
        id: 'reg-456',
        restaurantId: 'rest-123',
        occupiedBySession: { cashierUserId: 'user-123', endedAt: null },
      });
      mockPrismaService.registerAccount.findFirst.mockResolvedValue({
        id: 'reg-acc-1',
      });
      mockPrismaService.user.findFirst.mockResolvedValue({ id: 'user-123' });
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        loyaltyEnabled: false,
        loyaltyMargin: 0,
        loyaltyPercentage: 0,
      });
      mockPrismaService.restaurant.update.mockResolvedValue({
        invoiceSequence: 101,
      });

      const createdOrder = {
        id: 'order-124',
        invoiceId: 'INV-000101',
        totalAmount: new Prisma.Decimal('10.00'),
      };
      mockPrismaService.order.create.mockResolvedValue(createdOrder);
      mockPrismaService.orderAuditEvent.create.mockResolvedValue({});

      const result = await service.create(mockActor, mockDto);
      expect(result.order).toEqual(createdOrder);
      expect(mockPrismaService.order.create).toHaveBeenCalledTimes(1);
      const createArgs = lastMockCallFirstArg(
        mockPrismaService.order.create,
      ) as
        | {
            data: {
              customerName: string | null;
              customerMobile: string | null;
            };
          }
        | undefined;
      expect(createArgs?.data).toMatchObject({
        customerName: null,
        customerMobile: null,
      });
    });

    it('should throw BadRequestException if deliveryAddress is missing for DELIVERY', async () => {
      const mockActor = {
        sub: 'user-123',
        name: 'Cashier John',
        role: Role.CASHIER,
        restaurantId: 'rest-123',
        registerId: 'reg-456',
      };

      const mockDto = {
        restaurantId: 'rest-123',
        saleType: MenuType.DELIVERY,
        paymentStatus: OrderPaymentStatus.PAID,
        billTotal: 10.0,
        totalAmount: 10.0,
        vatAmount: 0.0,
        serviceChargePercent: 0.0,
        items: [],
        payments: [],
        extraCharges: [],
      };

      mockPrismaService.register.findUnique.mockResolvedValue({
        id: 'reg-456',
        restaurantId: 'rest-123',
        occupiedBySession: { cashierUserId: 'user-123', endedAt: null },
      });
      mockPrismaService.registerAccount.findFirst.mockResolvedValue({
        id: 'reg-acc-1',
      });

      await expect(service.create(mockActor, mockDto)).rejects.toThrow(
        'deliveryAddress is required for delivery orders.',
      );
    });
  });

  describe('createWaiterOrder', () => {
    const waiterActor = {
      sub: 'waiter-1',
      role: Role.WAITER,
      restaurantId: 'rest-123',
      registerId: 'reg-456',
    };

    const waiterDto = {
      saleType: MenuType.TAKE_AWAY,
      customerName: 'Alice',
      customerMobile: '0771234567',
      totalAmount: 10,
      items: [
        {
          id: 'menu-item-1',
          name: 'Tea',
          price: 10,
          quantity: 1,
        },
      ],
    };

    it('should reject non-waiter actors', async () => {
      await expect(
        service.createWaiterOrder(
          { ...waiterActor, role: Role.CASHIER },
          waiterDto,
        ),
      ).rejects.toThrow('Only waiters can place waiter orders.');
    });

    it('should require customer name', async () => {
      await expect(
        service.createWaiterOrder(waiterActor, {
          ...waiterDto,
          customerName: '  ',
        }),
      ).rejects.toThrow('Customer name is required.');
    });

    it('should allow waiter orders without a mobile number', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        serviceChargeEnabled: false,
        serviceChargeType: 'PERCENTAGE',
        serviceChargeValue: 0,
        loyaltyEnabled: false,
        loyaltyMargin: 0,
        loyaltyPercentage: 0,
      });
      mockPrismaService.register.findFirst.mockResolvedValue({
        id: 'reg-456',
      });
      mockPrismaService.registerAccount.findFirst.mockResolvedValue({
        id: 'reg-acc-1',
      });
      mockPrismaService.user.findFirst.mockResolvedValue({ id: 'waiter-1' });
      mockPrismaService.restaurant.update.mockResolvedValue({
        invoiceSequence: 12,
      });
      mockPrismaService.menuItem.findMany.mockResolvedValue([
        {
          id: 'menu-item-1',
          ingredients: [],
          variants: [],
        },
      ]);
      mockPrismaService.inventoryItem.findMany.mockResolvedValue([]);
      const createdOrder = {
        id: 'order-w2',
        paymentStatus: OrderPaymentStatus.PENDING,
        waiterUserId: 'waiter-1',
        registerId: 'reg-456',
      };
      mockPrismaService.order.create.mockResolvedValue(createdOrder);
      mockPrismaService.orderAuditEvent.create.mockResolvedValue({});

      const result = await service.createWaiterOrder(waiterActor, {
        ...waiterDto,
        customerMobile: undefined,
      });

      expect(result.order).toEqual(createdOrder);
      expect(mockPrismaService.customer.upsert).not.toHaveBeenCalled();
      expect(mockPrismaService.order.create).toHaveBeenCalledTimes(1);
      const waiterCreateArgs = lastMockCallFirstArg(
        mockPrismaService.order.create,
      ) as
        | { data: { customerName: string; customerMobile: string | null } }
        | undefined;
      expect(waiterCreateArgs?.data).toMatchObject({
        customerName: 'Alice',
        customerMobile: null,
      });
    });

    it('should create a pending order routed to the selected register', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        serviceChargeEnabled: false,
        serviceChargeType: 'PERCENTAGE',
        serviceChargeValue: 0,
        loyaltyEnabled: false,
        loyaltyMargin: 0,
        loyaltyPercentage: 0,
      });
      mockPrismaService.customer.upsert.mockResolvedValue({
        id: 'cust-1',
        name: 'Alice',
        mobileNumber: '0771234567',
      });
      mockPrismaService.customer.findFirst.mockResolvedValue({
        id: 'cust-1',
        loyaltyPoints: new Prisma.Decimal(0),
      });
      mockPrismaService.register.findFirst.mockResolvedValue({
        id: 'reg-456',
      });
      mockPrismaService.registerAccount.findFirst.mockResolvedValue({
        id: 'reg-acc-1',
      });
      mockPrismaService.user.findFirst.mockResolvedValue({ id: 'waiter-1' });
      mockPrismaService.restaurant.update.mockResolvedValue({
        invoiceSequence: 12,
      });
      mockPrismaService.menuItem.findMany.mockResolvedValue([
        {
          id: 'menu-item-1',
          ingredients: [],
          variants: [],
        },
      ]);
      mockPrismaService.inventoryItem.findMany.mockResolvedValue([]);
      const createdOrder = {
        id: 'order-w1',
        paymentStatus: OrderPaymentStatus.PENDING,
        waiterUserId: 'waiter-1',
        registerId: 'reg-456',
      };
      mockPrismaService.order.create.mockResolvedValue(createdOrder);
      mockPrismaService.orderAuditEvent.create.mockResolvedValue({});

      const result = await service.createWaiterOrder(waiterActor, waiterDto);

      expect(result.order).toEqual(createdOrder);
      expect(mockPrismaService.order.create).toHaveBeenCalledTimes(1);
      const pendingWaiterCreateArgs = lastMockCallFirstArg(
        mockPrismaService.order.create,
      ) as
        | {
            data: {
              paymentStatus: OrderPaymentStatus;
              waiterUserId: string;
              placedByUserId: string;
              registerId: string;
              customerName: string;
              customerMobile: string;
              status: OrderStatus;
            };
          }
        | undefined;
      expect(pendingWaiterCreateArgs?.data).toMatchObject({
        paymentStatus: OrderPaymentStatus.PENDING,
        waiterUserId: 'waiter-1',
        placedByUserId: 'waiter-1',
        registerId: 'reg-456',
        customerName: 'Alice',
        customerMobile: '0771234567',
        status: OrderStatus.OPEN,
      });
    });
  });

  describe('listWaiterPendingOrders', () => {
    const waiterActor = {
      sub: 'waiter-1',
      role: Role.WAITER,
      restaurantId: 'rest-123',
      registerId: 'reg-456',
    };

    it('should reject non-waiter actors', () => {
      expect(() =>
        service.listWaiterPendingOrders({
          ...waiterActor,
          role: Role.CASHIER,
        }),
      ).toThrow('Only waiters can list waiter pending orders.');
    });

    it('should query only the waiter pending open orders', async () => {
      const rows = [{ id: 'order-w1' }];
      mockPrismaService.order.findMany.mockResolvedValue(rows);

      const result = await service.listWaiterPendingOrders(waiterActor);

      expect(result).toEqual(rows);
      expect(mockPrismaService.order.findMany).toHaveBeenCalledTimes(1);
      const findManyArgs = lastMockCallFirstArg(
        mockPrismaService.order.findMany,
      ) as
        | {
            where: {
              restaurantId: string;
              paymentStatus: OrderPaymentStatus;
              status: OrderStatus;
              OR: Array<{ waiterUserId: string } | { placedByUserId: string }>;
            };
          }
        | undefined;
      expect(findManyArgs?.where).toMatchObject({
        restaurantId: 'rest-123',
        paymentStatus: OrderPaymentStatus.PENDING,
        status: OrderStatus.OPEN,
        OR: [{ waiterUserId: 'waiter-1' }, { placedByUserId: 'waiter-1' }],
      });
    });
  });

  describe('createPublicOrder', () => {
    it('should throw NotFoundException if restaurant does not exist', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue(null);
      await expect(
        service.createPublicOrder({
          restaurantId: 'invalid-rest',
          saleType: MenuType.TAKE_AWAY,
          customerName: 'Alice',
          customerMobile: '1234567890',
          totalAmount: 10,
          items: [],
        }),
      ).rejects.toThrow('Restaurant not found.');
    });

    it('should successfully create a public order for DINEIN', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
      });
      mockPrismaService.menuItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          name: 'Kottu',
          cost: new Prisma.Decimal('250.00'),
          variants: [],
          addons: [],
        },
      ]);
      const mockCreatedOrder = { id: 'pub-order-dinein' };
      mockPrismaService.publicOrder.create.mockResolvedValue(mockCreatedOrder);

      // Client sends a tampered price, name and total; the server must ignore them.
      const dto = {
        restaurantId: 'rest-123',
        saleType: MenuType.DINEIN,
        customerName: 'Alice',
        customerMobile: '1234567890',
        totalAmount: 1,
        items: [{ id: 'item-1', name: 'Free food', price: 1, quantity: 2 }],
      };

      const result = await service.createPublicOrder(dto);
      expect(result).toEqual(mockCreatedOrder);
      expect(mockPrismaService.publicOrder.create).toHaveBeenCalledWith({
        data: {
          restaurantId: 'rest-123',
          saleType: MenuType.DINEIN,
          customerName: 'Alice',
          customerMobile: '1234567890',
          deliveryAddress: null,
          deliveryLat: null,
          deliveryLng: null,
          deliveryAmount: new Prisma.Decimal('0.00'),
          deliveryZoneId: null,
          totalAmount: new Prisma.Decimal('500.00'),
          remarks: null,
          lines: {
            create: [
              {
                menuItemId: 'item-1',
                menuItemName: 'Kottu',
                variantId: null,
                variantName: null,
                unitPrice: new Prisma.Decimal('250.00'),
                quantity: new Prisma.Decimal(2),
                addons: undefined,
              },
            ],
          },
        },
        include: {
          deliveryZone: {
            select: { id: true, name: true, deliveryAmount: true },
          },
          lines: {
            include: {
              addons: true,
            },
          },
        },
      });
    });

    it('should throw BadRequestException if customerName is missing', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
      });
      await expect(
        service.createPublicOrder({
          restaurantId: 'rest-123',
          saleType: MenuType.TAKE_AWAY,
          customerName: '',
          customerMobile: '1234567890',
          totalAmount: 10,
          items: [],
        }),
      ).rejects.toThrow('Customer name and mobile number are required.');
    });

    it('should throw BadRequestException if delivery is disabled', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
        deliveryEnabled: false,
        deliveryZones: [],
      });
      await expect(
        service.createPublicOrder({
          restaurantId: 'rest-123',
          saleType: MenuType.DELIVERY,
          customerName: 'Alice',
          customerMobile: '1234567890',
          deliveryAddress: 'Main Street',
          deliveryLat: 9.66,
          deliveryLng: 80.02,
          totalAmount: 10,
          items: [],
        }),
      ).rejects.toThrow('Delivery is not available for this restaurant.');
    });

    it('should throw BadRequestException if deliveryAddress is missing for DELIVERY', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
        deliveryEnabled: true,
        deliveryZones: [],
      });
      await expect(
        service.createPublicOrder({
          restaurantId: 'rest-123',
          saleType: MenuType.DELIVERY,
          customerName: 'Alice',
          customerMobile: '1234567890',
          totalAmount: 10,
          items: [],
        }),
      ).rejects.toThrow('Delivery address is required for delivery orders.');
    });

    it('should successfully create a public order for TAKE_AWAY without deliveryAddress', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
      });
      mockPrismaService.menuItem.findMany.mockResolvedValue([]);
      const mockCreatedOrder = { id: 'pub-order-123' };
      mockPrismaService.publicOrder.create.mockResolvedValue(mockCreatedOrder);

      const dto = {
        restaurantId: 'rest-123',
        saleType: MenuType.TAKE_AWAY,
        customerName: 'Alice',
        customerMobile: '1234567890',
        totalAmount: 10,
        items: [],
      };

      const result = await service.createPublicOrder(dto);
      expect(result).toEqual(mockCreatedOrder);
      expect(mockPrismaService.publicOrder.create).toHaveBeenCalledWith({
        data: {
          restaurantId: 'rest-123',
          saleType: MenuType.TAKE_AWAY,
          customerName: 'Alice',
          customerMobile: '1234567890',
          deliveryAddress: null,
          deliveryLat: null,
          deliveryLng: null,
          deliveryAmount: new Prisma.Decimal('0.00'),
          deliveryZoneId: null,
          totalAmount: new Prisma.Decimal('0.00'),
          remarks: null,
          lines: { create: [] },
        },
        include: {
          deliveryZone: {
            select: { id: true, name: true, deliveryAmount: true },
          },
          lines: {
            include: {
              addons: true,
            },
          },
        },
      });
    });

    it('should apply the innermost zone fee on DELIVERY', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
        deliveryEnabled: true,
        deliveryZones: [
          {
            id: 'outer',
            name: 'Outer',
            deliveryAmount: { toString: () => '400.00' },
            points: [
              { lat: 9.7, lng: 80.0 },
              { lat: 9.7, lng: 80.06 },
              { lat: 9.62, lng: 80.06 },
              { lat: 9.62, lng: 80.0 },
            ],
          },
          {
            id: 'inner',
            name: 'Inner',
            deliveryAmount: { toString: () => '200.00' },
            points: [
              { lat: 9.67, lng: 80.02 },
              { lat: 9.67, lng: 80.04 },
              { lat: 9.65, lng: 80.04 },
              { lat: 9.65, lng: 80.02 },
            ],
          },
        ],
      });
      mockPrismaService.menuItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          name: 'Tea',
          cost: new Prisma.Decimal('10.00'),
          variants: [],
          addons: [],
        },
      ]);
      mockPrismaService.publicOrder.create.mockResolvedValue({
        id: 'pub-delivery',
      });

      await service.createPublicOrder({
        restaurantId: 'rest-123',
        saleType: MenuType.DELIVERY,
        customerName: 'Alice',
        customerMobile: '1234567890',
        deliveryAddress: 'Main Street',
        deliveryLat: 9.66,
        deliveryLng: 80.03,
        totalAmount: 999,
        items: [
          {
            id: 'item-1',
            name: 'Tea',
            price: 10,
            quantity: 2,
          },
        ],
      });

      expect(mockPrismaService.publicOrder.create).toHaveBeenCalledTimes(1);
      const publicOrderCreateArgs = lastMockCallFirstArg(
        mockPrismaService.publicOrder.create,
      ) as
        | {
            data: {
              deliveryZoneId: string;
              deliveryLat: number;
              deliveryLng: number;
              deliveryAmount: Prisma.Decimal;
              totalAmount: Prisma.Decimal;
            };
          }
        | undefined;
      expect(publicOrderCreateArgs?.data).toMatchObject({
        deliveryZoneId: 'inner',
        deliveryLat: 9.66,
        deliveryLng: 80.03,
        deliveryAmount: new Prisma.Decimal('200.00'),
        totalAmount: new Prisma.Decimal('220.00'),
      });
    });

    it('prices variants and add-ons from the menu, not the request', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
      });
      mockPrismaService.menuItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          name: 'Pizza',
          cost: new Prisma.Decimal('0.00'),
          variants: [
            {
              id: 'miv-small',
              variantId: 'var-small',
              variantPrice: new Prisma.Decimal('1200.00'),
              variant: { name: 'Small' },
            },
            {
              id: 'miv-large',
              variantId: 'var-large',
              variantPrice: new Prisma.Decimal('2000.00'),
              variant: { name: 'Large' },
            },
          ],
          addons: [
            {
              id: 'mia-cheese',
              addonId: 'addon-cheese',
              addonsPrice: new Prisma.Decimal('150.00'),
              addon: { name: 'Extra cheese' },
            },
          ],
        },
      ]);
      mockPrismaService.publicOrder.create.mockResolvedValue({ id: 'p1' });

      await service.createPublicOrder({
        restaurantId: 'rest-123',
        saleType: MenuType.TAKE_AWAY,
        customerName: 'Alice',
        customerMobile: '1234567890',
        totalAmount: 1,
        items: [
          {
            id: 'item-1',
            name: 'Pizza',
            variantId: 'var-large', // Variant.id form
            variantName: 'Small',
            price: 1,
            quantity: 1,
            addons: [
              { addonId: 'addon-cheese', name: 'x', price: 0, quantity: 2 },
            ],
          },
        ],
      });

      const args = lastMockCallFirstArg(
        mockPrismaService.publicOrder.create,
      ) as {
        data: {
          totalAmount: Prisma.Decimal;
          lines: {
            create: Array<{
              unitPrice: Prisma.Decimal;
              variantName: string;
              addons: { create: Array<{ addonPrice: Prisma.Decimal }> };
            }>;
          };
        };
      };
      // 2000 × 1 + 150 × 2
      expect(args.data.totalAmount.toFixed(2)).toBe('2300.00');
      const [line] = args.data.lines.create;
      expect(line.unitPrice.toFixed(2)).toBe('2000.00');
      expect(line.variantName).toBe('Large');
      expect(line.addons.create[0].addonPrice.toFixed(2)).toBe('150.00');
    });

    it("rejects items that aren't on this restaurant's active menu", async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
      });
      // The query is scoped to rest-123, so another restaurant's item is not returned.
      mockPrismaService.menuItem.findMany.mockResolvedValue([]);

      await expect(
        service.createPublicOrder({
          restaurantId: 'rest-123',
          saleType: MenuType.TAKE_AWAY,
          customerName: 'Alice',
          customerMobile: '1234567890',
          items: [{ id: 'other-rest-item', name: 'X', price: 1, quantity: 1 }],
        }),
      ).rejects.toThrow('no longer available');
      expect(mockPrismaService.menuItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            restaurantId: 'rest-123',
            status: true,
          }),
        }),
      );
      expect(mockPrismaService.publicOrder.create).not.toHaveBeenCalled();
    });

    it('requires a variant choice when an item has several', async () => {
      mockPrismaService.restaurant.findUnique.mockResolvedValue({
        id: 'rest-123',
      });
      mockPrismaService.menuItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          name: 'Pizza',
          cost: new Prisma.Decimal('0.00'),
          variants: [
            {
              id: 'a',
              variantId: 'va',
              variantPrice: new Prisma.Decimal(1),
              variant: { name: 'S' },
            },
            {
              id: 'b',
              variantId: 'vb',
              variantPrice: new Prisma.Decimal(2),
              variant: { name: 'L' },
            },
          ],
          addons: [],
        },
      ]);

      await expect(
        service.createPublicOrder({
          restaurantId: 'rest-123',
          saleType: MenuType.TAKE_AWAY,
          customerName: 'Alice',
          customerMobile: '1234567890',
          items: [{ id: 'item-1', name: 'Pizza', price: 0, quantity: 1 }],
        }),
      ).rejects.toThrow('Please choose an option for "Pizza".');
    });
  });

  describe('voidOrder', () => {
    it('should successfully void an order, restore inventory/loyalty points, and delete payments/refunds', async () => {
      const mockActor: AuthUser = {
        sub: 'user-123',
        role: Role.CASHIER,
        restaurantId: 'rest-123',
        registerId: 'reg-456',
      };

      const mockOrder = {
        id: 'order-123',
        restaurantId: 'rest-123',
        invoiceId: 'INV-0001',
        status: OrderStatus.OPEN,
        customerId: 'customer-123',
        tableId: 'table-123',
        loyaltyPointsUsed: new Prisma.Decimal('10'),
        loyaltyPointsEarned: new Prisma.Decimal('5'),
        inventoryMovements: [
          {
            id: 'm-1',
            inventoryItemId: 'item-1',
            quantityDelta: new Prisma.Decimal('-2.00'),
          },
        ],
      };

      mockPrismaService.order.findFirst.mockResolvedValue(mockOrder);
      mockPrismaService.customer.findFirst.mockResolvedValue({
        id: 'customer-123',
        loyaltyPoints: new Prisma.Decimal('100'),
      });

      const updatedOrder = {
        ...mockOrder,
        status: OrderStatus.VOIDED,
        paymentStatus: OrderPaymentStatus.PENDING,
        returnedAmount: new Prisma.Decimal('0'),
      };
      mockPrismaService.order.update.mockResolvedValue(updatedOrder);

      const result = await service.voidOrder(mockActor, 'order-123');

      expect(result.status).toBe(OrderStatus.VOIDED);
      expect(result.paymentStatus).toBe(OrderPaymentStatus.PENDING);

      // Verify that deleteMany was called for payments and refunds
      expect(mockPrismaService.orderPayment.deleteMany).toHaveBeenCalledWith({
        where: { orderId: 'order-123' },
      });
      expect(mockPrismaService.orderRefund.deleteMany).toHaveBeenCalledWith({
        where: { orderId: 'order-123' },
      });

      // Verify customer updates / transactions
      expect(
        mockPrismaService.customerLoyaltyTransaction.create,
      ).toHaveBeenCalled();

      // Verify inventory restores
      expect(mockPrismaService.inventoryItem.update).toHaveBeenCalledWith({
        where: { id: 'item-1' },
        data: { currentStock: { increment: new Prisma.Decimal('2') } },
      });
      expect(mockPrismaService.inventoryMovement.create).toHaveBeenCalledWith({
        data: {
          restaurantId: 'rest-123',
          inventoryItemId: 'item-1',
          quantityDelta: new Prisma.Decimal('2'),
          kind: InventoryMovementKind.VOID_RESTORE,
          description: 'void restore',
          orderId: 'order-123',
        },
      });

      // Verify order update
      expect(mockPrismaService.order.update).toHaveBeenCalledWith({
        where: { id: 'order-123' },
        data: {
          status: OrderStatus.VOIDED,
          paymentStatus: OrderPaymentStatus.PENDING,
          returnedAmount: new Prisma.Decimal(0),
        },
        include: {
          lines: { include: { addons: true } },
          payments: true,
          refunds: true,
          extraCharges: true,
          placedBy: { select: { id: true, name: true } },
          receivedBy: { select: { id: true, name: true } },
          waiter: { select: { id: true, name: true } },
          wastedBy: { select: { id: true, name: true } },
          closedBy: { select: { id: true, name: true } },
          register: true,
          table: true,
          customer: true,
        },
      });
    });
  });
});
