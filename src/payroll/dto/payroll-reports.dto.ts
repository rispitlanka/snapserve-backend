import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsString, Matches } from 'class-validator';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class EmployeeStatementQueryDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-01', description: 'Inclusive' })
  @IsDateString()
  from!: string;

  @ApiProperty({ example: '2026-12-31', description: 'Inclusive' })
  @IsDateString()
  to!: string;
}

export class MonthRangeQueryDto {
  @ApiProperty({ example: '2026-01' })
  @Matches(MONTH, { message: 'from must look like 2026-01.' })
  from!: string;

  @ApiProperty({ example: '2026-12' })
  @Matches(MONTH, { message: 'to must look like 2026-12.' })
  to!: string;
}

export class MonthQueryDto {
  @ApiProperty({ example: '2026-12' })
  @Matches(MONTH, { message: 'month must look like 2026-12.' })
  month!: string;
}
