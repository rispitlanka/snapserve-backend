import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class MergeOrdersDto {
  @ApiProperty({
    description: 'Target order id that will receive items/payments',
  })
  @IsString()
  targetOrderId!: string;
}
