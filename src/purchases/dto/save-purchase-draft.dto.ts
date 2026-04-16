import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional } from 'class-validator';

export class SavePurchaseDraftDto {
  @ApiPropertyOptional({
    description:
      'Partial form payload for autosave drafts. This can be incomplete while the user is typing.',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}
