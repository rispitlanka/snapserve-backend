import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class CreateExpenseCategoryDto {
  @ApiProperty({ example: 'Kitchen', minLength: 1 })
  @IsString()
  @MinLength(1)
  name!: string;
}
