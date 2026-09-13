import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { PublicMenuController } from './public-menu.controller';
import { MenuService } from './menu.service';

describe('PublicMenuController', () => {
  let controller: PublicMenuController;
  let service: MenuService;

  const mockMenuService = {
    getPublicMenu: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicMenuController],
      providers: [
        {
          provide: MenuService,
          useValue: mockMenuService,
        },
      ],
    }).compile();

    controller = module.get<PublicMenuController>(PublicMenuController);
    service = module.get<MenuService>(MenuService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getPublicMenu', () => {
    it('should return menu data when restaurant is found', async () => {
      const mockResult = {
        restaurant: { id: 'rest-123', name: 'Test Restaurant', logoUrl: null },
        categories: [
          {
            id: 'cat-1',
            name: 'Burgers',
            iconUrl: 'https://res.cloudinary.com/demo/starters.png',
            status: true,
          },
        ],
        items: [
          {
            id: 'item-1',
            name: 'Classic Burger',
            status: true,
            category: {
              id: 'cat-1',
              name: 'Burgers',
              iconUrl: 'https://res.cloudinary.com/demo/starters.png',
            },
            variants: [],
            addons: [],
          },
        ],
      };

      mockMenuService.getPublicMenu.mockResolvedValue(mockResult);

      const result = await controller.getPublicMenu('rest-123');

      expect(service.getPublicMenu).toHaveBeenCalledWith('rest-123');
      expect(result).toEqual(mockResult);
    });

    it('should throw NotFoundException if service throws NotFoundException', async () => {
      mockMenuService.getPublicMenu.mockRejectedValue(
        new NotFoundException('Restaurant not found.'),
      );

      await expect(controller.getPublicMenu('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw NotFoundException if restaurantId is empty', async () => {
      await expect(controller.getPublicMenu('')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
