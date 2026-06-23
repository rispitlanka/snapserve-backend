import { ApiProperty } from '@nestjs/swagger';
import { IsDateString } from 'class-validator';

export class DashboardSummaryQueryDto {
  @ApiProperty({
    example: '2026-01-01',
    description: 'Start date (inclusive, YYYY-MM-DD)',
  })
  @IsDateString()
  startDate!: string;

  @ApiProperty({
    example: '2026-01-31',
    description: 'End date (inclusive, YYYY-MM-DD)',
  })
  @IsDateString()
  endDate!: string;
}
