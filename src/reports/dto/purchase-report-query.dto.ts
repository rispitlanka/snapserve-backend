import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString } from 'class-validator';

export class PurchaseReportQueryDto {
  @ApiPropertyOptional({
    example: 'cl_inventory_item_id',
    description: 'Inventory item ID to report on',
  })
  @IsOptional()
  @IsString()
  itemId?: string;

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
