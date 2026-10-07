import {
  DefaultBillPrintType,
  RestaurantType,
  ServiceChargeType,
} from '@prisma/client';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  IsUrl,
  Min,
  IsNumber,
} from 'class-validator';
import {
  emptyStringToUndefined,
  trimLowerString,
  trimString,
} from './dto-transform.util';

/** Super admin only: can update any field including locked ones for restaurant admins. */
export class UpdateRestaurantDto {
  @ApiPropertyOptional({
    description: 'Display name (bills, UI)',
    minLength: 2,
  })
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MinLength(2)
  displayName?: string;

  @ApiPropertyOptional({ enum: RestaurantType })
  @IsOptional()
  @IsEnum(RestaurantType)
  restaurantType?: RestaurantType;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @IsUrl({ require_protocol: true })
  logoUrl?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  addressLine1?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  addressLine2?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  province?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  postalCode?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  country?: string;

  @ApiPropertyOptional({
    description: 'Primary contact phone (digits only, 10–15)',
  })
  @Transform(({ value }) => emptyStringToUndefined(value))
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{10,15}$/, {
    message: 'mobileNumber must be 10–15 digits',
  })
  mobileNumber?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimLowerString(value))
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @IsUrl({ require_protocol: true })
  website?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  businessRegistrationNumber?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  taxId?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'HEX brand color of the restaurant',
    example: '#ff0000',
  })
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  brandColor?: string;

  @ApiPropertyOptional({
    description: 'Whether to show image previews of items on the POS screen',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  imagePreviewOnPosScreen?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  serviceChargeEnabled?: boolean;

  @ApiPropertyOptional({ enum: ServiceChargeType })
  @IsOptional()
  @IsEnum(ServiceChargeType)
  serviceChargeType?: ServiceChargeType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  serviceChargeValue?: number;

  @ApiPropertyOptional({
    enum: DefaultBillPrintType,
    description:
      'Default bill print behavior after POS payment: HARDCOPY, SOFTCOPY, or ASK_EVERY_TIME',
  })
  @IsOptional()
  @IsEnum(DefaultBillPrintType)
  defaultBillPrintType?: DefaultBillPrintType;
}
