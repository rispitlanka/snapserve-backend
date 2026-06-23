import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { OrderPaymentLineDto } from './create-order.dto';

export class RefundOrderLineDto {
  @ApiProperty({ description: 'Order line id' })
  @IsString()
  orderLineId!: string;

  @ApiProperty({
    description:
      'Quantity to return for this line (added to already returned qty)',
  })
  @IsNumber()
  @Min(0.001)
  @Type(() => Number)
  returnQty!: number;

  @ApiPropertyOptional({
    description:
      'Optional return amount for this line. If omitted, computed as returnQty * unitPrice.',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  returnAmount?: number;

  @ApiPropertyOptional({
    description:
      'Optional refund amount for this line. If omitted, defaults to returnAmount.',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  refundAmount?: number;
}

export class RefundOrderDto {
  @ApiProperty({ type: [RefundOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RefundOrderLineDto)
  items!: RefundOrderLineDto[];

  @ApiPropertyOptional({ type: [OrderPaymentLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderPaymentLineDto)
  refunds?: OrderPaymentLineDto[];
}
