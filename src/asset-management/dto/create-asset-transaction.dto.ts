import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

export class CreateAssetTransactionDto {
  @ApiProperty({
    enum: AssetTransactionType,
    example: AssetTransactionType.ADD,
    description: 'Transaction type: ADD or DEDUCT',
  })
  @IsEnum(AssetTransactionType)
  type: AssetTransactionType;

  @ApiProperty({
    example: 5,
    description: 'Quantity added or deducted (minimum 1)',
  })
  @IsInt()
  @Min(1)
  quantityChanged: number;

  @ApiProperty({
    enum: AssetTransactionReason,
    example: AssetTransactionReason.PURCHASED,
    description: 'Reason for the transaction',
  })
  @IsEnum(AssetTransactionReason)
  reason: AssetTransactionReason;

  @ApiProperty({
    example: '2026-04-28T10:00:00.000Z',
    description: 'Date and time of the transaction (ISO 8601)',
  })
  @IsISO8601()
  date: string;

  @ApiProperty({
    example: 'John Doe',
    description: 'Name of the person who handled the transaction',
  })
  @IsString()
  @IsNotEmpty()
  handledBy: string;

  @ApiPropertyOptional({
    example: 'Purchased for new kitchen setup',
    description: 'Additional notes for the transaction',
  })
  @IsOptional()
  @IsString()
  notes?: string;
}
