import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString } from 'class-validator';

export class MenuSalesReportQueryDto {
  @ApiPropertyOptional({
    example: 'cl_category_id',
    description:
      'Menu category ID. When omitted or empty, returns ordered quantities across all categories.',
  })
  @IsOptional()
  @IsString()
  categoryId?: string;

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
