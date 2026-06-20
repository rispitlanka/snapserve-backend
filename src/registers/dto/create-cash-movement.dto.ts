import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { CashMovementMethod, CashMovementType } from '@prisma/client';

export class CreateCashMovementDto {
  @ApiProperty({ enum: CashMovementType })
  @IsEnum(CashMovementType)
  type!: CashMovementType;

  @ApiProperty({ enum: CashMovementMethod })
  @IsEnum(CashMovementMethod)
  method!: CashMovementMethod;

  @ApiProperty({ example: 100 })
  @IsNumber()
  @Type(() => Number)
  @Min(0.01)
  amount!: number;

  @ApiPropertyOptional({ example: 'Petty cash for change' })
  @IsOptional()
  @IsString()
  note?: string;
}
