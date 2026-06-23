import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class UpdateAssetItemDto {
  @ApiPropertyOptional({
    example: 'Industrial Freezer',
    description: 'Updated name of the asset item',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({
    example: 'clx1abc123def456',
    description: 'Updated category ID',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  categoryId?: string;

  @ApiPropertyOptional({
    example: 'clx2xyz789ghi012',
    description: 'Updated location ID',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  locationId?: string;
}
