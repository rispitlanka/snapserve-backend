import { ApiProperty } from '@nestjs/swagger';
import { IsObject } from 'class-validator';

export class UpsertPrintSettingsDto {
  @ApiProperty({
    description: 'Arbitrary print settings (stored as JSONB)',
    example: { paperSize: 'A4', fontSize: 12 },
  })
  @IsObject()
  settings!: Record<string, unknown>;
}
