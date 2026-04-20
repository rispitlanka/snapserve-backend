import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class MarkKotPrintedDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Optional specific line ids to mark as KOT printed',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  orderLineIds?: string[];
}
