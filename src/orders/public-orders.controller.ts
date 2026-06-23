import {
  Controller,
  Get,
  Param,
  Query,
  NotFoundException,
} from '@nestjs/common';
import { ApiOperation, ApiTags, ApiQuery } from '@nestjs/swagger';
import { OrdersService } from './orders.service';

@ApiTags('Public Orders')
@Controller('public/orders')
export class PublicOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @ApiOperation({
    summary: 'Get public bill details by invoice ID and restaurant ID',
  })
  @ApiQuery({ name: 'restaurantId', required: true, type: String })
  @Get(':invoiceId/bill')
  getPublicBill(
    @Param('invoiceId') invoiceId: string,
    @Query('restaurantId') restaurantId: string,
  ) {
    if (!restaurantId) {
      throw new NotFoundException('Restaurant ID is required');
    }
    return this.ordersService.getPublicBill(invoiceId, restaurantId);
  }
}
