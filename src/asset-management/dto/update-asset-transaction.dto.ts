import { ApiPropertyOptional } from '@nestjs/swagger';
import { AssetTransactionReason, AssetTransactionType } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class UpdateAssetTransactionDto {
  @ApiPropertyOptional({
    enum: AssetTransactionType,
    example: AssetTransactionType.DEDUCT,
    description: 'Updated transaction type',
  })
  @IsOptional()
  @IsEnum(AssetTransactionType)
  type?: AssetTransactionType;

  @ApiPropertyOptional({
    example: 2,
    description: 'Updated quantity changed (minimum 1)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  quantityChanged?: number;

  @ApiPropertyOptional({
    enum: AssetTransactionReason,
    example: AssetTransactionReason.BROKEN,
    description: 'Updated reason for the transaction',
  })
  @IsOptional()
  @IsEnum(AssetTransactionReason)
  reason?: AssetTransactionReason;

  @ApiPropertyOptional({
    example: '2026-04-28T14:30:00.000Z',
    description: 'Updated date of the transaction (ISO 8601)',
  })
  @IsOptional()
  @IsISO8601()
  date?: string;

  @ApiPropertyOptional({
    example: 'Jane Smith',
    description: 'Updated name of the person who handled the transaction',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  handledBy?: string;

  @ApiPropertyOptional({
    example: 'Oven broke down during service',
    description: 'Updated notes for the transaction',
  })
  @IsOptional()
  @IsString()
  notes?: string;
}
