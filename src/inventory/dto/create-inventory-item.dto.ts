import { InventoryUnit } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimString } from '../../common/utils/dto-transform.util';

export class CreateInventoryItemDto {
  @ApiPropertyOptional({
    description:
      'Unique id for this inventory item (provided by client or auto-generated)',
    example: 'inv-tomato-grade-a',
  })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MinLength(1)
  id?: string;

  @ApiProperty({ description: 'SKU or custom item code', example: 'SKU-001' })
  @IsString()
  sku!: string;

  @ApiProperty({ example: 'Tomato Grade A' })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ description: 'Item category id' })
  @IsString()
  categoryId!: string;

  @ApiPropertyOptional({ description: 'Item sub-category id' })
  @IsOptional()
  @IsString()
  subCategoryId?: string;

  @ApiPropertyOptional({ description: 'Brand id' })
  @IsOptional()
  @IsString()
  brandId?: string;

  @ApiProperty({ enum: InventoryUnit })
  @IsEnum(InventoryUnit)
  unit!: InventoryUnit;

  @ApiPropertyOptional({
    description: 'Whether low-stock alert tracking is enabled for this item',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  alertEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Minimum stock threshold. Required when alertEnabled is true.',
    example: 10,
  })
  @ValidateIf((dto: CreateInventoryItemDto) => dto.alertEnabled === true)
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  minStock?: number;

  @ApiPropertyOptional({
    description: 'ISO date (expiry)',
    example: '2026-12-31',
  })
  @IsOptional()
  @IsDateString()
  expiryDate?: string;
}
