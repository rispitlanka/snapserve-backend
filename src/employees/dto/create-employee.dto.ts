import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmploymentType, PayType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Optional text: trims, and turns "" into null so a field can be cleared. */
const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? null : t;
};

export class CreateEmployeeDto {
  @ApiProperty({ example: 'Kamal Perera' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  fullName!: string;

  @ApiProperty({
    example: 'Chef',
    description: 'Free text: Chef, Cook, Waiter, Cleaner…',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  designation!: string;

  @ApiPropertyOptional({
    enum: EmploymentType,
    default: EmploymentType.PERMANENT,
  })
  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType;

  @ApiProperty({
    example: '2026-01-15',
    description: 'Date the employee started (YYYY-MM-DD).',
  })
  @IsDateString()
  joinDate!: string;

  @ApiProperty({ enum: PayType })
  @IsEnum(PayType)
  payType!: PayType;

  @ApiProperty({
    example: 45000,
    description:
      'Rate per month (MONTHLY), per day (DAILY) or per hour (HOURLY).',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  basicRate!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  epfEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(40)
  epfNumber?: string | null;

  @ApiPropertyOptional({ example: '199012345678' })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(20)
  nic?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsUrl({ require_tld: false })
  photoUrl?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(80)
  bankName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(40)
  bankAccountNo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(120)
  emergencyName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(20)
  emergencyPhone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
