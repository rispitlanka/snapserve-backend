import { PartialType } from '@nestjs/swagger';
import { CreateCashierNoteDto } from './create-cashier-note.dto';

export class UpdateCashierNoteDto extends PartialType(CreateCashierNoteDto) {}
