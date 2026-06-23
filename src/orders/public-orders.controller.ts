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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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

  @ApiOperation({
    summary: 'Create a new public order',
    description:
      'Allows customers to place orders directly without logging in (e.g. by scanning a QR code at a dining table).',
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
    summary: 'Get public order details by ID',
    description:
      'Allows customers to check the status of their order by its unique ID.',
  })
  @ApiParam({
    name: 'id',
    description: 'The public order ID',
    example: 'pub-order-123',
  })
  @ApiOkResponse({
    description: 'Public order details retrieved successfully.',
  })
  @ApiNotFoundResponse({ description: 'Public order not found.' })
  @Get(':id')
  async getPublicOrder(@Param('id') id: string) {
    if (!id) {
      throw new NotFoundException('Public order ID is required');
    }
    return this.ordersService.getPublicOrder(id);
  }
}
