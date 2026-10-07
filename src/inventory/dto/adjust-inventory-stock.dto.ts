import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export const STOCK_ADJUSTMENT_DIRECTIONS = ['ADD', 'DEDUCT'] as const;
export type StockAdjustmentDirection =
  (typeof STOCK_ADJUSTMENT_DIRECTIONS)[number];

export class AdjustInventoryStockDto {
  @ApiProperty({
    description:
      'Quantity to add or deduct. Direction decides which way stock moves.',
    example: 2.5,
  })
  @IsNumber()
  @Type(() => Number)
  count!: number;

  @ApiPropertyOptional({
    enum: STOCK_ADJUSTMENT_DIRECTIONS,
    default: 'DEDUCT',
    description:
      'ADD increases on-hand stock. DEDUCT decreases it. Defaults to DEDUCT.',
  })
  @IsOptional()
  @IsIn(STOCK_ADJUSTMENT_DIRECTIONS)
  direction?: StockAdjustmentDirection;

  @ApiProperty({
    description: 'Reason for manual stock adjustment',
    example: 'Damaged stock found during audit',
  })
  @IsString()
  @MinLength(2)
  reason!: string;
}
