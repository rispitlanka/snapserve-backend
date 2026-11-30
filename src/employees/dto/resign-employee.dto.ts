import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmployeeStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class ResignEmployeeDto {
  @ApiProperty({
    example: '2026-12-31',
    description: 'Last working day (YYYY-MM-DD).',
  })
  @IsDateString()
  leaveDate!: string;

  @ApiPropertyOptional({
    enum: [EmployeeStatus.RESIGNED, EmployeeStatus.TERMINATED],
    default: EmployeeStatus.RESIGNED,
  })
  @IsOptional()
  @IsIn([EmployeeStatus.RESIGNED, EmployeeStatus.TERMINATED])
  status?: 'RESIGNED' | 'TERMINATED';

  @ApiPropertyOptional({ description: 'Appended to the employee notes.' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  reason?: string;
}
