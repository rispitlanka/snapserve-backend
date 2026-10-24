import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class SelectRegisterDto {
  @ApiProperty({
    description:
      'Register ID. Cashiers occupy this register; waiters send pending orders to it.',
  })
  @IsString()
  registerId!: string;
}
