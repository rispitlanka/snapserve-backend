import { Controller, Get, Param, NotFoundException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { MenuService } from './menu.service';

@ApiTags('Public Menu')
@Controller('public/menu')
export class PublicMenuController {
  constructor(private readonly menuService: MenuService) {}

  @ApiOperation({
    summary: 'Get public menu categories and items for a restaurant',
  })
  @Get(':restaurantId')
  async getPublicMenu(@Param('restaurantId') restaurantId: string) {
    if (!restaurantId) {
      throw new NotFoundException('Restaurant ID is required');
    }
    return this.menuService.getPublicMenu(restaurantId);
  }
}
