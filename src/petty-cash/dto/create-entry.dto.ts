import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';

// Local copies matching Prisma enums (to avoid tight coupling to generated client types)
export enum PettyCashEntryType {
  EXPENSE = 'EXPENSE',
  REIMBURSEMENT = 'REIMBURSEMENT',
}

export enum PettyCashReimbursementSource {
  BANK = 'BANK',
  REGISTER = 'REGISTER',
}

export class CreatePettyCashEntryDto {
  @ApiProperty({ description: 'Register id for this petty cash entry' })
  @IsString()
  registerId!: string;

  @ApiProperty({ enum: PettyCashEntryType })
  @IsEnum(PettyCashEntryType)
  type!: PettyCashEntryType;

  @ApiProperty({ description: 'Entry date/time (ISO string)' })
  @IsDateString()
  date!: string;

  @ApiProperty({ description: 'Amount for this entry' })
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amount!: number;

  @ApiPropertyOptional({ description: 'Receipt number (for expenses)' })
  @IsOptional()
  @IsString()
  receiptNumber?: string;

  @ApiPropertyOptional({ description: 'Payee name' })
  @IsOptional()
  @IsString()
  payeeName?: string;

  @ApiPropertyOptional({ description: 'Description / note' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    enum: PettyCashReimbursementSource,
    description: 'Required when type is REIMBURSEMENT',
  })
  @ValidateIf(
    (dto: CreatePettyCashEntryDto) =>
      dto.type === PettyCashEntryType.REIMBURSEMENT,
  )
  @IsEnum(PettyCashReimbursementSource)
  reimbursementSource?: PettyCashReimbursementSource;

  @ApiPropertyOptional({
    description:
      'Register id when reimbursementSource is REGISTER (cash moved from another register)',
  })
  @ValidateIf(
    (dto: CreatePettyCashEntryDto) =>
      dto.type === PettyCashEntryType.REIMBURSEMENT &&
      dto.reimbursementSource === PettyCashReimbursementSource.REGISTER,
  )
  @IsString()
  reimbursementRegisterId?: string;
}
