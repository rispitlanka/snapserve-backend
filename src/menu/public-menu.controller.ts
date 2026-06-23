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
      'Retrieves the basic details of the restaurant along with active menu categories and active menu items including their variants and addons.',
  })
  @ApiParam({
    name: 'restaurantId',
    type: String,
    description: 'The unique ID/business ID of the restaurant',
    example: 'rest-123',
  })
  @ApiOkResponse({
    description: 'Successfully retrieved public menu information.',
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
