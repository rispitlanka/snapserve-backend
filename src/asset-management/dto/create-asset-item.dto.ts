import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';

export class CreateAssetItemDto {
  @ApiProperty({ example: 'ASSET-001', description: 'Unique identifier for the asset item' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ example: 'Commercial Oven', description: 'Name of the asset item' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'clx1abc123def456', description: 'ID of the asset category' })
  @IsString()
  @IsNotEmpty()
  categoryId: string;

  @ApiProperty({ example: 'clx2xyz789ghi012', description: 'ID of the asset location' })
  @IsString()
  @IsNotEmpty()
  locationId: string;

  @ApiPropertyOptional({ example: 3, description: 'Initial quantity of the asset item (default 0)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  currentQuantity?: number;
}
