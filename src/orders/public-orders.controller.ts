import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { OrdersService } from './orders.service';

@ApiTags('Public Orders')
@Controller('public/orders')
export class PublicOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @ApiOperation({
    summary: 'Get public bill details by invoice ID and restaurant ID',
  })
  @ApiQuery({ name: 'restaurantId', required: true, type: String })
  @ApiQuery({
    name: 't',
    required: true,
    type: String,
    description:
      'Share token from GET /orders/:id/public-bill-link. Without a valid token the bill is not returned.',
  })
  @Get(':invoiceId/bill')
  getPublicBill(
    @Param('invoiceId') invoiceId: string,
    @Query('restaurantId') restaurantId: string,
    @Query('t') token: string,
  ) {
    if (!restaurantId) {
      throw new NotFoundException('Restaurant ID is required');
    }
    return this.ordersService.getPublicBill(invoiceId, restaurantId, token);
  }

  @ApiOperation({
    summary: 'Create a new public order',
    description:
      'Allows customers to place orders without logging in. For DELIVERY, send deliveryAddress plus deliveryLat/deliveryLng. The server finds the innermost matching zone, sets deliveryAmount, and adds that fee to the order total. Orders outside every zone are rejected.',
  })
  @ApiBody({ type: CreatePublicOrderDto })
  @ApiCreatedResponse({
    description: 'The public order has been successfully created.',
  })
  @ApiBadRequestResponse({ description: 'Invalid order input data.' })
  @Post()
  async createPublicOrder(@Body() dto: CreatePublicOrderDto) {
    return this.ordersService.createPublicOrder(dto);
  }

  @ApiOperation({
    summary:
      'Check if any register of the restaurant is in use (occupied by a session)',
  })
  @ApiQuery({ name: 'restaurantId', required: true, type: String })
  @Get('register-check')
  async checkRegisterActive(@Query('restaurantId') restaurantId: string) {
    if (!restaurantId) {
      throw new NotFoundException('Restaurant ID is required');
    }
    return this.ordersService.checkActiveRegisters(restaurantId);
  }
}
