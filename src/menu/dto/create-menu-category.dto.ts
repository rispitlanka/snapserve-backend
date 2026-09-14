import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';

export class CreateMenuCategoryDto {
  @ApiProperty({ example: 'Main Course' })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional({
    description:
      'Category icon URL (set automatically when an icon file is uploaded)',
    example: 'https://res.cloudinary.com/demo/image/upload/starters.png',
  })
  @IsOptional()
  @IsString()
  iconUrl?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  status?: boolean;
}
