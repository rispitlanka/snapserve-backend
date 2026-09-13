import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, Max, Min } from 'class-validator';

export class DeliveryZonePointDto {
  @ApiProperty({ example: 9.67, description: 'Latitude in Sri Lanka' })
  @IsNumber()
  @Type(() => Number)
  @Min(5.7)
  @Max(10)
  lat!: number;

  @ApiProperty({ example: 80.02, description: 'Longitude in Sri Lanka' })
  @IsNumber()
  @Type(() => Number)
  @Min(79.4)
  @Max(82.1)
  lng!: number;
}
