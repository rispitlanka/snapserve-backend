import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class CreateAssetLocationDto {
  @ApiProperty({
    example: 'Storage Room',
    description: 'Name of the asset location',
  })
  @IsString()
  @IsNotEmpty()
  name: string;
}
