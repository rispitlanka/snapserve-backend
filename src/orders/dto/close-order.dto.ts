import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class CloseOrderDto {
  @ApiPropertyOptional({
    description:
      'Allow manual close even if payment status is not PAID (admin override)',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
