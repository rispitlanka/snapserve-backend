import { OrderPayMethod } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsNumber,
  Min,
  IsArray,
  ValidateNested,
  IsString,
  IsNotEmpty,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreditSettlementDto {
  @ApiProperty({
    description: 'Amount to settle (partial or full remaining balance)',
  })
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amount!: number;

  @ApiProperty({ enum: OrderPayMethod })
  @IsEnum(OrderPayMethod)
  method!: OrderPayMethod;
}

export class CreditSettlementItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  orderId!: string;

  @ApiProperty({ description: 'Amount to settle for this specific order' })
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amount!: number;
}

export class BulkCreditSettlementDto {
  @ApiProperty({ enum: OrderPayMethod })
  @IsEnum(OrderPayMethod)
  method!: OrderPayMethod;

  @ApiProperty({ type: [CreditSettlementItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreditSettlementItemDto)
  settlements!: CreditSettlementItemDto[];
}
