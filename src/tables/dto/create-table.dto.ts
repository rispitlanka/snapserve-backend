import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class CreateTableDto {
  @ApiProperty({ example: 'Table 1' })
  @IsString()
  name!: string;
}
