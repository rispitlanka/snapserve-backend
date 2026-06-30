import { RestaurantType, ServiceChargeType } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
  MinLength,
  IsUrl,
} from 'class-validator';

export class CreateRestaurantDto {
  @ApiProperty({
    description:
      'Permanent business ID for this restaurant (cannot be changed later). Used as primary key.',
    example: 'rispit-downtown-01',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  id!: string;

  @ApiProperty({
    description:
      'Display name shown in the app and on bills (restaurant admin can update this).',
    example: 'Rispit Downtown',
    minLength: 2,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  displayName!: string;

  @ApiProperty({
    enum: RestaurantType,
    description:
      'Restaurant category (cannot be changed by restaurant admin after creation).',
  })
  @IsEnum(RestaurantType)
  restaurantType!: RestaurantType;

  @ApiPropertyOptional({
    description:
      'Logo image URL. Optional; if you send a "logo" file in multipart/form-data on POST /restaurants, that upload overrides this field.',
  })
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
    example: '9876543210',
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
    description:
      'Optional; cannot be changed by restaurant admin after creation (super admin only).',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  businessRegistrationNumber?: string;

  @ApiPropertyOptional({
    description:
      'Optional; cannot be changed by restaurant admin after creation (super admin only).',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  taxId?: string;

  @ApiPropertyOptional({
    description: 'Whether the restaurant is active',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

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

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  serviceChargeEnabled?: boolean;

  @ApiPropertyOptional({ enum: ServiceChargeType, default: ServiceChargeType.PERCENTAGE })
  @IsOptional()
  @IsEnum(ServiceChargeType)
  serviceChargeType?: ServiceChargeType;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  serviceChargeValue?: number;
}
