import { AssetTransactionReason, AssetTransactionType } from '@prisma/client';
import { IsEnum, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';

export class UpdateAssetTransactionDto {
  @IsOptional()
  @IsEnum(AssetTransactionType)
  type?: AssetTransactionType;

  @IsOptional()
  @IsInt()
  @Min(1)
  quantityChanged?: number;

  @IsOptional()
  @IsEnum(AssetTransactionReason)
  reason?: AssetTransactionReason;

  @IsOptional()
  @IsISO8601()
  date?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  handledBy?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
