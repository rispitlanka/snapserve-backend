import { Controller, Get, Param, NotFoundException } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { MenuService } from './menu.service';

@ApiTags('Public Menu')
@Controller('public/menu')
export class PublicMenuController {
  constructor(private readonly menuService: MenuService) {}

  @ApiOperation({
    summary: 'Get public menu categories and items for a restaurant',
    description:
      'Retrieves restaurant details, active menu categories and items (with variants and addons), and delivery zones when delivery is enabled. Each zone includes name, deliveryAmount, and polygon points. Nested zones are allowed; the innermost zone wins at checkout.',
  })
  @ApiParam({
    name: 'restaurantId',
    type: String,
    description: 'The unique ID/business ID of the restaurant',
    example: 'rest-123',
  })
  @ApiOkResponse({
    description:
      'Restaurant, categories, items, and deliveryZones (empty when delivery is disabled).',
  })
  @ApiNotFoundResponse({
    description: 'Restaurant not found.',
  })
  @Get(':restaurantId')
  async getPublicMenu(@Param('restaurantId') restaurantId: string) {
    if (!restaurantId) {
      throw new NotFoundException('Restaurant ID is required');
    }
    return this.menuService.getPublicMenu(restaurantId);
  }
}
