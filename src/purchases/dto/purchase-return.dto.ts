import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MaxDecimalPlaces } from '../../common/validators/max-decimal-places.validator';

/** Refund methods supported in the first version of purchase returns. */
export const PURCHASE_RETURN_REFUND_METHODS = [
  'CASH',
  'BANK_TRANSFER',
] as const;
export type PurchaseReturnRefundMethod =
  (typeof PURCHASE_RETURN_REFUND_METHODS)[number];

export class PurchaseReturnLineDto {
  @ApiProperty({ description: 'Purchase line (PurchaseItem) being returned' })
  @IsString()
  purchaseItemId!: string;

  @ApiProperty({ description: 'Quantity to send back', example: 6 })
  @IsNumber()
  @Min(0.001)
  @MaxDecimalPlaces(3)
  @Type(() => Number)
  quantity!: number;
}

export class CreatePurchaseReturnDto {
  @ApiProperty({ type: [PurchaseReturnLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseReturnLineDto)
  lines!: PurchaseReturnLineDto[];

  @ApiPropertyOptional({
    description:
      'Defaults to now. Cannot be in the future or before the purchase was received.',
  })
  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @ApiPropertyOptional({ description: 'Why the goods are being returned' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    enum: PURCHASE_RETURN_REFUND_METHODS,
    description:
      'Required when part of the return value is refunded (nothing left owed to reduce).',
  })
  @IsOptional()
  @IsIn(PURCHASE_RETURN_REFUND_METHODS)
  refundMethod?: PurchaseReturnRefundMethod;

  @ApiPropertyOptional({
    description:
      'Register receiving a CASH refund; it must have an open session.',
  })
  @IsOptional()
  @IsString()
  registerId?: string;
}

export class CancelPurchaseReturnDto {
  @ApiPropertyOptional({ description: 'Why the return is being cancelled' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
