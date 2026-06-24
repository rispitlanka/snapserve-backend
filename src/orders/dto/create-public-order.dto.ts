import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
  IsEnum,
  IsIn,
  ValidateIf,
  IsNotEmpty,
} from 'class-validator';
import { MenuType } from '@prisma/client';

export class CreatePublicOrderLineAddonDto {
  @ApiProperty()
  @IsString()
  addonId!: string;

  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty()
  @IsNumber()
  @Type(() => Number)
  price!: number;

  @ApiProperty()
  @IsNumber()
  @Min(0.001)
  @Type(() => Number)
  quantity!: number;
}

export class CreatePublicOrderLineDto {
  @ApiProperty()
  @IsString()
  id!: string; // menuItemId

  @ApiProperty()
  @IsString()
  name!: string; // menuItemName

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  variantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  variantName?: string;

  @ApiProperty()
  @IsNumber()
  @Type(() => Number)
  price!: number;

  @ApiProperty()
  @IsNumber()
  @Min(0.001)
  @Type(() => Number)
  quantity!: number;

  @ApiPropertyOptional({ type: [CreatePublicOrderLineAddonDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePublicOrderLineAddonDto)
  addons?: CreatePublicOrderLineAddonDto[];
}

export class CreatePublicOrderDto {
  @ApiProperty()
  @IsString()
  restaurantId!: string;

  @ApiProperty({ enum: MenuType, description: 'Order sale type (DINEIN, TAKE_AWAY, or DELIVERY)' })
  @IsEnum(MenuType)
  @IsIn([MenuType.DINEIN, MenuType.TAKE_AWAY, MenuType.DELIVERY])
  saleType!: MenuType;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  customerName!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  customerMobile!: string;

  @ApiPropertyOptional()
  @ValidateIf((dto: CreatePublicOrderDto) => dto.saleType === MenuType.DELIVERY)
  @IsString()
  @IsNotEmpty()
  deliveryAddress?: string;

  @ApiProperty()
  @IsNumber()
  @Type(() => Number)
  totalAmount!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({ type: [CreatePublicOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePublicOrderLineDto)
  items!: CreatePublicOrderLineDto[];
}
