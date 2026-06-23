import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { PublicOrdersController } from './public-orders.controller';
import { OrdersService } from './orders.service';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';

describe('PublicOrdersController', () => {
  let controller: PublicOrdersController;
  let service: OrdersService;

  const mockOrdersService = {
    createPublicOrder: jest.fn(),
    getPublicBill: jest.fn(),
    getPublicOrder: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicOrdersController],
      providers: [
        {
          provide: OrdersService,
          useValue: mockOrdersService,
        },
      ],
    }).compile();

    controller = module.get<PublicOrdersController>(PublicOrdersController);
    service = module.get<OrdersService>(OrdersService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('createPublicOrder', () => {
    it('should create a public order successfully', async () => {
      const dto: CreatePublicOrderDto = {
        restaurantId: 'rest-123',
        tableId: 'table-5',
        customerName: 'Alice',
        customerMobile: '1234567890',
        deliveryAddress: undefined,
        totalAmount: 25.5,
        remarks: 'No onions',
        items: [
          {
            id: 'item-1',
            name: 'Classic Burger',
            price: 12.5,
            quantity: 2,
            addons: [],
          },
        ],
      };

      const mockCreatedOrder = {
        id: 'pub-order-999',
        status: 'PENDING',
        ...dto,
        createdAt: new Date(),
      };

      mockOrdersService.createPublicOrder.mockResolvedValue(mockCreatedOrder);

      const result = await controller.createPublicOrder(dto);

      expect(service.createPublicOrder).toHaveBeenCalledWith(dto);
      expect(result).toEqual(mockCreatedOrder);
    });

    it('should throw NotFoundException if service throws NotFoundException', async () => {
      const dto: CreatePublicOrderDto = {
        restaurantId: 'invalid-rest',
        items: [],
        totalAmount: 0,
      };

      mockOrdersService.createPublicOrder.mockRejectedValue(
        new NotFoundException('Restaurant not found.'),
      );

      await expect(controller.createPublicOrder(dto)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getPublicOrder', () => {
    it('should return the public order details if found', async () => {
      const mockOrder = {
        id: 'pub-order-123',
        restaurantId: 'rest-123',
        status: 'PENDING',
        totalAmount: 25.5,
        lines: [],
      };

      mockOrdersService.getPublicOrder.mockResolvedValue(mockOrder);

      const result = await controller.getPublicOrder('pub-order-123');

      expect(service.getPublicOrder).toHaveBeenCalledWith('pub-order-123');
      expect(result).toEqual(mockOrder);
    });

    it('should throw NotFoundException if order is not found', async () => {
      mockOrdersService.getPublicOrder.mockRejectedValue(
        new NotFoundException('Public order not found.'),
      );

      await expect(controller.getPublicOrder('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw NotFoundException if id is empty', async () => {
      await expect(controller.getPublicOrder('')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
