import { AssetTransactionReason, AssetTransactionType } from '@prisma/client';
import { IsEnum, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';

export class CreateAssetTransactionDto {
  @IsEnum(AssetTransactionType)
  type: AssetTransactionType;

  @IsInt()
  @Min(1)
  quantityChanged: number;

  @IsEnum(AssetTransactionReason)
  reason: AssetTransactionReason;

  @IsISO8601()
  date: string;

  @IsString()
  @IsNotEmpty()
  handledBy: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
