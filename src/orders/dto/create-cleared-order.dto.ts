import { MenuType } from '@prisma/client';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateClearedOrderLineDto {
  @ApiPropertyOptional()
  @IsString()
  menuItemName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  variantName?: string;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0.001)
  @Type(() => Number)
  quantity!: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Type(() => Number)
  unitPrice!: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Type(() => Number)
  netAmount!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addonSummary?: string;
}

export class CreateClearedOrderDto {
  @ApiPropertyOptional({
    description:
      'Server order id to copy header and KOT-printed lines from. Omit for local-only KOT snapshots.',
  })
  @IsOptional()
  @IsString()
  orderId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  invoiceId?: string;

  @ApiPropertyOptional({ enum: MenuType })
  @IsOptional()
  @IsEnum(MenuType)
  saleType?: MenuType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tableId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tableName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  waiterUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  waiterName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerMobile?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cashierName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  registerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  totalAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ type: [CreateClearedOrderLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateClearedOrderLineDto)
  lines?: CreateClearedOrderLineDto[];
}
