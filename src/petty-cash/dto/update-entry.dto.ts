import { PartialType } from '@nestjs/swagger';
import { CreatePettyCashEntryDto } from './create-entry.dto';

export class UpdatePettyCashEntryDto extends PartialType(
  CreatePettyCashEntryDto,
) {}
