import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, IsString, Min } from 'class-validator';

export class SetOpeningBalanceDto {
  @ApiProperty({ description: 'Register id this petty cash belongs to' })
  @IsString()
  registerId!: string;

  @ApiProperty({ description: 'Initial petty cash amount for this register' })
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  amount!: number;
}

