import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateDeliverySettingsDto {
  @ApiPropertyOptional({
    description:
      'Whether customers can place delivery orders for this restaurant',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  deliveryEnabled?: boolean;

  @ApiPropertyOptional({
    description:
      'Restaurant latitude in Sri Lanka. Required to enable delivery. The zone map should center here.',
    example: 9.6615,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  @Type(() => Number)
  @Min(5.7)
  @Max(10)
  deliveryLat?: number | null;

  @ApiPropertyOptional({
    description:
      'Restaurant longitude in Sri Lanka. Required to enable delivery. The zone map should center here.',
    example: 80.0255,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  @Type(() => Number)
  @Min(79.4)
  @Max(82.1)
  deliveryLng?: number | null;
}
