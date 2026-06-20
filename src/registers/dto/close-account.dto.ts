import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, Min } from 'class-validator';

export class CloseAccountDto {
  @ApiProperty({ example: 500.0 })
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  cashOutAtClose!: number;
}
