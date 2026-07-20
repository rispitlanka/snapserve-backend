import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateCashierNoteDto {
  @ApiPropertyOptional({
    description: 'Optional short title for the note',
    example: 'Shift handover',
    maxLength: 200,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiProperty({
    description: 'Note body',
    example: 'Pending delivery for table 4 — customer called back.',
    minLength: 1,
  })
  @IsString()
  @MinLength(1)
  content!: string;
}
