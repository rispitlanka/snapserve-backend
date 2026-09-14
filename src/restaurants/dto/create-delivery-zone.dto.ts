import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { DeliveryZonePointDto } from './delivery-zone-point.dto';

export class CreateDeliveryZoneDto {
  @ApiProperty({ example: 'Inner Jaffna', minLength: 1 })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({
    description: 'Delivery fee in LKR for this zone',
    example: 200,
  })
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  deliveryAmount!: number;

  @ApiProperty({
    type: [DeliveryZonePointDto],
    description:
      'Closed polygon. Any number of unique corners is allowed; the last point must repeat the first (A → B → … → A).',
    minItems: 4,
  })
  @IsArray()
  @ArrayMinSize(4)
  @ValidateNested({ each: true })
  @Type(() => DeliveryZonePointDto)
  points!: DeliveryZonePointDto[];
}

export class UpdateDeliveryZoneDto {
  @ApiPropertyOptional({ example: 'Outer Jaffna' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional({ example: 400 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  deliveryAmount?: number;

  @ApiPropertyOptional({
    type: [DeliveryZonePointDto],
    description:
      'Closed polygon. Any number of unique corners is allowed; the last point must repeat the first (A → B → … → A).',
    minItems: 4,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(4)
  @ValidateNested({ each: true })
  @Type(() => DeliveryZonePointDto)
  points?: DeliveryZonePointDto[];
}
