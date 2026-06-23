import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsString } from 'class-validator';

export class SalesReportQueryDto {
  @ApiProperty({
    example: 'cl_register_id',
    description: 'Register ID to report on',
  })
  @IsString()
  registerId!: string;

  @ApiProperty({
    example: '2026-06-01',
    description: 'Start date (inclusive, YYYY-MM-DD)',
  })
  @IsDateString()
  startDate!: string;

  @ApiProperty({
    example: '2026-06-11',
    description: 'End date (inclusive, YYYY-MM-DD)',
  })
  @IsDateString()
  endDate!: string;
}
