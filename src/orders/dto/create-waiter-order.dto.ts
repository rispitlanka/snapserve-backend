import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MenuType } from '@prisma/client';
import { CreatePublicOrderLineDto } from './create-public-order.dto';

export class CreateWaiterOrderDto {
  @ApiProperty({
    enum: MenuType,
    description: 'Order sale type (DINEIN, TAKE_AWAY, or DELIVERY)',
  })
  @IsEnum(MenuType)
  @IsIn([MenuType.DINEIN, MenuType.TAKE_AWAY, MenuType.DELIVERY])
  saleType!: MenuType;

  @ApiProperty({ description: 'Customer name (required for waiter orders)' })
  @IsString()
  @IsNotEmpty()
  customerName!: string;

  @ApiProperty({
    description: 'Customer mobile number (required for waiter orders)',
  })
  @IsString()
  @IsNotEmpty()
  customerMobile!: string;

  @ApiPropertyOptional({
    description: 'Required for delivery orders',
  })
  @ValidateIf((dto: CreateWaiterOrderDto) => dto.saleType === MenuType.DELIVERY)
  @IsString()
  @IsNotEmpty()
  deliveryAddress?: string;

  @ApiPropertyOptional({
    description: 'Optional table id for dine-in orders',
  })
  @IsOptional()
  @IsString()
  tableId?: string;

  @ApiProperty()
  @IsNumber()
  @Type(() => Number)
  totalAmount!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({
    description:
      'Client generated idempotency key to prevent duplicate orders on retries',
  })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @ApiProperty({ type: [CreatePublicOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePublicOrderLineDto)
  items!: CreatePublicOrderLineDto[];
}
