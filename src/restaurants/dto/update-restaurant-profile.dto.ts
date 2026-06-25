import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  IsUrl,
  Min,
  IsEnum,
  IsNumber,
} from 'class-validator';
import { ServiceChargeType } from '@prisma/client';

/**
 * Restaurant admin: display name, logo, contact & location only.
 * Cannot change business id, restaurant type, or legal fields here.
 */
export class UpdateRestaurantProfileDto {
  @ApiPropertyOptional({
    description: 'Display name (bills, UI)',
    minLength: 2,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MinLength(2)
  displayName?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsUrl({ require_protocol: true })
  logoUrl?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  addressLine1?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  addressLine2?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  province?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  postalCode?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  country?: string;

  @ApiPropertyOptional({
    description: 'Primary contact phone (digits only, 10–15)',
  })
  @Transform(({ value }) =>
    value === '' || value === undefined || value === null ? undefined : value,
  )
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{10,15}$/, {
    message: 'mobileNumber must be 10–15 digits',
  })
  mobileNumber?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsUrl({ require_protocol: true })
  website?: string;

  @ApiPropertyOptional({
    description: 'HEX brand color of the restaurant',
    example: '#ff0000',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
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
}
