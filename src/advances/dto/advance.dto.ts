import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AdvanceRecoveryMode, AdvanceSource } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trimOrUndefined = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? undefined : t;
};

export class CreateAdvanceDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiProperty({
    example: '2026-12-01',
    description: 'Date given. Must be today when paid from register cash.',
  })
  @IsDateString()
  date!: string;

  @ApiProperty({ example: 10000 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @ApiPropertyOptional({ example: 'Medical' })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(300)
  reason?: string;

  @ApiProperty({ enum: AdvanceSource })
  @IsEnum(AdvanceSource)
  source!: AdvanceSource;

  @ApiPropertyOptional({
    description: 'Register the cash came from. Required for REGISTER_CASH.',
  })
  @ValidateIf((o: CreateAdvanceDto) => o.source === AdvanceSource.REGISTER_CASH)
  @IsString()
  registerId?: string;

  @ApiPropertyOptional({
    enum: AdvanceRecoveryMode,
    default: AdvanceRecoveryMode.FULL_NEXT_PAYROLL,
  })
  @IsOptional()
  @IsEnum(AdvanceRecoveryMode)
  recoveryMode?: AdvanceRecoveryMode;

  @ApiPropertyOptional({
    example: 2500,
    description:
      'Required for MONTHLY_INSTALLMENT: amount recovered each payroll.',
  })
  @ValidateIf(
    (o: CreateAdvanceDto) =>
      o.recoveryMode === AdvanceRecoveryMode.MONTHLY_INSTALLMENT,
  )
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  installmentAmount?: number;

  @ApiPropertyOptional({
    description:
      'Client-generated id (e.g. a UUID). Sending the same key again returns the first advance instead of paying twice.',
  })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/, {
    message: 'idempotencyKey must be 8–64 letters, digits, - or _.',
  })
  idempotencyKey?: string;
}

export class ListAdvancesQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({
    description: 'true = with a balance still to recover; false = settled.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  open?: boolean;
}
