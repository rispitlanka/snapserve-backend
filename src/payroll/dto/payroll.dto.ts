import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AdjustmentKind, AdvanceSource } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthMessage = { message: 'month must look like 2026-12.' };

const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? null : t;
};

export class CreateRunDto {
  @ApiProperty({ example: '2026-12' })
  @Matches(MONTH, monthMessage)
  month!: string;
}

export class UpdatePayslipDto {
  @ApiPropertyOptional({
    nullable: true,
    description:
      'Total advance recovery for this payslip. null returns to the automatic amount.',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  advanceRecovery?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trimOrNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class PayPayslipsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsString({ each: true })
  payslipIds!: string[];

  @ApiProperty({ enum: AdvanceSource })
  @IsEnum(AdvanceSource)
  source!: AdvanceSource;

  @ApiPropertyOptional({ description: 'Required for REGISTER_CASH.' })
  @ValidateIf((o: PayPayslipsDto) => o.source === AdvanceSource.REGISTER_CASH)
  @IsString()
  registerId?: string;
}

export class EpfEtfPaidDto {
  @ApiProperty({ enum: AdvanceSource })
  @IsEnum(AdvanceSource)
  source!: AdvanceSource;

  @ApiPropertyOptional({ description: 'Required for REGISTER_CASH.' })
  @ValidateIf((o: EpfEtfPaidDto) => o.source === AdvanceSource.REGISTER_CASH)
  @IsString()
  registerId?: string;
}

export class CreateAdjustmentDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiProperty({ example: '2026-12' })
  @Matches(MONTH, monthMessage)
  periodMonth!: string;

  @ApiProperty({ enum: AdjustmentKind })
  @IsEnum(AdjustmentKind)
  kind!: AdjustmentKind;

  @ApiProperty({ example: 'Festival bonus' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(80)
  @Matches(/\S/, { message: 'label is required.' })
  label!: string;

  @ApiProperty({ example: 5000 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @ApiPropertyOptional({
    default: false,
    description: 'Additions only: counts toward EPF/ETF.',
  })
  @IsOptional()
  @IsBoolean()
  epfLiable?: boolean;
}

export class ListAdjustmentsQueryDto {
  @ApiProperty({ example: '2026-12' })
  @Matches(MONTH, monthMessage)
  month!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;
}

export class UpdatePayrollSettingsDto {
  @ApiPropertyOptional({ example: 26 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  workingDaysPerMonth?: number;

  @ApiPropertyOptional({ example: 8 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(24)
  hoursPerDay?: number;

  @ApiPropertyOptional({ example: 1.5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(5)
  otMultiplier?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  otEpfLiable?: boolean;

  @ApiPropertyOptional({ example: 8 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  epfEmployeeRate?: number;

  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  epfEmployerRate?: number;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  etfRate?: number;
}
