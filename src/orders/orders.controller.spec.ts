import { Test, TestingModule } from '@nestjs/testing';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { Role } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';

describe('OrdersController', () => {
  let controller: OrdersController;

  const mockOrdersService = {
    listPendingPublicOrders: jest.fn(),
    create: jest.fn(),
    updateOrder: jest.fn(),
    list: jest.fn(),
    listSales: jest.fn(),
    todayPaymentSummary: jest.fn(),
    getTopSellingItems: jest.fn(),
    getById: jest.fn(),
    voidOrder: jest.fn(),
    markWaste: jest.fn(),
    settleCredit: jest.fn(),
    bulkSettleCredit: jest.fn(),
    refundOrder: jest.fn(),
    closeOrder: jest.fn(),
    moveTable: jest.fn(),
    mergeOrders: jest.fn(),
    splitOrder: jest.fn(),
    markKotPrinted: jest.fn(),
    getPublicOrderById: jest.fn(),
    createWaiterOrder: jest.fn(),
    listWaiterPendingOrders: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        {
          provide: OrdersService,
          useValue: mockOrdersService,
        },
      ],
    }).compile();

    controller = module.get<OrdersController>(OrdersController);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('listPendingPublicOrders', () => {
    it('should list all pending public orders for the cashier', async () => {
      const mockActor: AuthUser = {
        sub: 'user-123',
        role: Role.CASHIER,
        restaurantId: 'rest-123',
        registerId: 'reg-456',
      };

      const mockOrders = [
        {
          id: 'pub-order-1',
          restaurantId: 'rest-123',
          status: 'PENDING',
          totalAmount: 15.0,
          lines: [],
        },
      ];

      mockOrdersService.listPendingPublicOrders.mockResolvedValue(mockOrders);

      const result = await controller.listPendingPublicOrders(mockActor);

      expect(mockOrdersService.listPendingPublicOrders).toHaveBeenCalledWith(
        mockActor,
      );
      expect(result).toEqual(mockOrders);
    });
  });

  describe('listWaiterPendingOrders', () => {
    it('should list pending orders for the waiter', async () => {
      const mockActor: AuthUser = {
        sub: 'waiter-1',
        role: Role.WAITER,
        restaurantId: 'rest-123',
        registerId: 'reg-456',
      };
      const mockOrders = [{ id: 'order-1', paymentStatus: 'PENDING' }];
      mockOrdersService.listWaiterPendingOrders.mockResolvedValue(mockOrders);

      const result = await controller.listWaiterPendingOrders(mockActor);

      expect(mockOrdersService.listWaiterPendingOrders).toHaveBeenCalledWith(
        mockActor,
      );
      expect(result).toEqual(mockOrders);
    });
  });

  describe('createWaiterOrder', () => {
    it('should place a waiter pending order', async () => {
      const mockActor: AuthUser = {
        sub: 'waiter-1',
        role: Role.WAITER,
        restaurantId: 'rest-123',
        registerId: 'reg-456',
      };
      const dto = {
        saleType: 'TAKE_AWAY' as const,
        customerName: 'Alice',
        customerMobile: '0771234567',
        totalAmount: 10,
        items: [{ id: 'item-1', name: 'Tea', price: 10, quantity: 1 }],
      };
      const created = { order: { id: 'order-1' }, warnings: [] };
      mockOrdersService.createWaiterOrder.mockResolvedValue(created);

      const result = await controller.createWaiterOrder(
        mockActor,
        dto as never,
      );

      expect(mockOrdersService.createWaiterOrder).toHaveBeenCalledWith(
        mockActor,
        dto,
      );
      expect(result).toEqual(created);
    });
  });

  describe('getPublicOrderById', () => {
    it('should retrieve public order details if owned by the same restaurant', async () => {
      const mockActor: AuthUser = {
        sub: 'user-123',
        role: Role.CASHIER,
        restaurantId: 'rest-123',
        registerId: 'reg-456',
      };

      const mockOrder = {
        id: 'pub-order-123',
        restaurantId: 'rest-123',
        status: 'PENDING',
        totalAmount: 15.0,
        lines: [],
      };

      mockOrdersService.getPublicOrderById.mockResolvedValue(mockOrder);

      const result = await controller.getPublicOrderById(
        mockActor,
        'pub-order-123',
      );

      expect(mockOrdersService.getPublicOrderById).toHaveBeenCalledWith(
        mockActor,
        'pub-order-123',
      );
      expect(result).toEqual(mockOrder);
    });
  });
});
