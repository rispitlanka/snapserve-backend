import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const emptyToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? null : t;
};

export class AttendanceDayQueryDto {
  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  date!: string;
}

export class AttendanceMonthQueryDto {
  @ApiProperty({ example: '2026-12' })
  @Matches(MONTH, { message: 'month must look like 2026-12.' })
  month!: string;

  @ApiPropertyOptional({ description: 'Limit the grid to one employee.' })
  @IsOptional()
  @IsString()
  employeeId?: string;
}

export class AttendanceEntryDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiProperty({ enum: AttendanceStatus })
  @IsEnum(AttendanceStatus)
  status!: AttendanceStatus;

  @ApiPropertyOptional({
    example: '08:30',
    description: 'Sri Lanka time, HH:mm.',
  })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(HHMM, { message: 'checkIn must be HH:mm.' })
  checkIn?: string | null;

  @ApiPropertyOptional({
    example: '17:30',
    description: 'Earlier than checkIn means the shift ended after midnight.',
  })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(HHMM, { message: 'checkOut must be HH:mm.' })
  checkOut?: string | null;

  @ApiPropertyOptional({ example: 2, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(24)
  otHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class BulkAttendanceDto {
  @ApiProperty({
    example: '2026-12-01',
    description: 'Today or any past date.',
  })
  @IsDateString()
  date!: string;

  @ApiProperty({ type: [AttendanceEntryDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AttendanceEntryDto)
  records!: AttendanceEntryDto[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Employees whose mark for this date should be removed.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  clearEmployeeIds?: string[];
}
