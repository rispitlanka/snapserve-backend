import { Test, TestingModule } from '@nestjs/testing';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { Role } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';

describe('OrdersController', () => {
  let controller: OrdersController;
  let service: OrdersService;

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
    service = module.get<OrdersService>(OrdersService);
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
        name: 'Cashier John',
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

      expect(service.listPendingPublicOrders).toHaveBeenCalledWith(mockActor);
      expect(result).toEqual(mockOrders);
    });
  });

  describe('getPublicOrderById', () => {
    it('should retrieve public order details if owned by the same restaurant', async () => {
      const mockActor: AuthUser = {
        sub: 'user-123',
        name: 'Cashier John',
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

      expect(service.getPublicOrderById).toHaveBeenCalledWith(
        mockActor,
        'pub-order-123',
      );
      expect(result).toEqual(mockOrder);
    });
  });
});
