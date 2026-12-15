import { MenuType } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { trimString } from '../../common/utils/dto-transform.util';

export class CreateMenuItemVariantPriceDto {
  @ApiProperty({ description: 'Variant id' })
  @IsString()
  id!: string;

  @ApiProperty({ example: 20 })
  @IsNumber()
  @Type(() => Number)
  varientPrice!: number;

  @ApiPropertyOptional({
    description: 'When false, this size is hidden on the POS.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  status?: boolean;
}

export class CreateMenuItemAddonPriceDto {
  @ApiProperty({ description: 'Addon id' })
  @IsString()
  id!: string;

  @ApiProperty({ example: 15 })
  @IsNumber()
  @Type(() => Number)
  addonsPrice!: number;
}

export class CreateMenuItemDto {
  @ApiPropertyOptional({
    description:
      'Unique id for this menu item (provided by client or auto-generated)',
    example: 'menu-chicken-biryani',
  })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MinLength(1)
  id?: string;

  @ApiProperty({
    description: 'SKU or custom menu item code',
    example: 'SKU-MENU-001',
  })
  @IsString()
  sku!: string;

  @ApiProperty({ example: 'Chicken Biryani' })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ description: 'Menu category id' })
  @IsString()
  categoryId!: string;

  @ApiProperty({
    description: 'Menu type(s). Send both for Dinein + Take Away.',
    isArray: true,
    enum: MenuType,
    example: [MenuType.DINEIN, MenuType.TAKE_AWAY],
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsEnum(MenuType, { each: true })
  menuType!: MenuType[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  kotEnabled?: boolean;

  @ApiProperty({ example: 199 })
  @IsNumber()
  @Type(() => Number)
  cost!: number;

  @ApiPropertyOptional({ example: 'https://...' })
  @IsOptional()
  @IsString()
  menuImage?: string;

  @ApiPropertyOptional({ type: [CreateMenuItemVariantPriceDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateMenuItemVariantPriceDto)
  varients?: CreateMenuItemVariantPriceDto[];

  @ApiPropertyOptional({ type: [CreateMenuItemAddonPriceDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateMenuItemAddonPriceDto)
  addons?: CreateMenuItemAddonPriceDto[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  status?: boolean;
}
