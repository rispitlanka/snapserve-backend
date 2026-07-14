import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString } from 'class-validator';

export class ClosedRegistersReportQueryDto {
  @ApiPropertyOptional({
    example: 'cl_register_id',
    description: 'Filter by Register ID (optional)',
  })
  @IsOptional()
  @IsString()
  registerId?: string;

  @ApiPropertyOptional({
    example: '2026-06-01',
    description: 'Start date for filtering closedAt (inclusive, YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    example: '2026-06-11',
    description: 'End date for filtering closedAt (inclusive, YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;
}
