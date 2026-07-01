import { PurchasePaymentMethod } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { MaxDecimalPlaces } from '../../common/validators/max-decimal-places.validator';

export class CreatePurchaseItemDto {
  @ApiProperty({ description: 'Inventory item id' })
  @IsString()
  inventoryItemId!: string;

  @ApiProperty({ example: 'Tomato Grade A' })
  @IsString()
  itemName!: string;

  @ApiProperty({ example: 10 })
  @IsNumber()
  @Type(() => Number)
  quantity!: number;

  @ApiPropertyOptional({ example: 'Batch A' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 50 })
  @IsNumber()
  @MaxDecimalPlaces(3)
  @Type(() => Number)
  purchasePrice!: number;

  @ApiProperty({ example: 65 })
  @IsNumber()
  @MaxDecimalPlaces(3)
  @Type(() => Number)
  sellingPrice!: number;

  @ApiProperty({ example: 500 })
  @IsNumber()
  @MaxDecimalPlaces(3)
  @Type(() => Number)
  total!: number;
}

export class CreatePurchaseDto {
  @ApiProperty()
  @IsString()
  supplierId!: string;

  @ApiProperty({ description: 'ISO date-time for receive date' })
  @IsDateString()
  receiveDate!: string;

  @ApiPropertyOptional({
    description:
      'Required when paymentMethod is CREDIT. ISO date-time before which the credit should be settled.',
  })
  @IsOptional()
  @IsDateString()
  creditDueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  refNo?: string;

  @ApiProperty({ enum: PurchasePaymentMethod })
  @IsEnum(PurchasePaymentMethod)
  paymentMethod!: PurchasePaymentMethod;

  @ApiProperty({ description: 'Must equal sum of line totals' })
  @IsNumber()
  @MaxDecimalPlaces(3)
  @Type(() => Number)
  subTotal!: number;

  @ApiPropertyOptional({ description: 'Required when paymentMethod is CASH' })
  @IsOptional()
  @IsString()
  registerId?: string;

  @ApiProperty({ type: [CreatePurchaseItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseItemDto)
  items!: CreatePurchaseItemDto[];
}
