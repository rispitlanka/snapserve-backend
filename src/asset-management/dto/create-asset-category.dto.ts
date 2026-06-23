import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class CreateAssetCategoryDto {
  @ApiProperty({
    example: 'Kitchen Equipment',
    description: 'Name of the asset category',
  })
  @IsString()
  @IsNotEmpty()
  name: string;
}
