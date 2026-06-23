import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsString } from 'class-validator';

export class MenuSalesReportQueryDto {
  @ApiProperty({
    example: 'cl_category_id',
    description: 'Menu category ID to report on',
  })
  @IsString()
  categoryId!: string;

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
