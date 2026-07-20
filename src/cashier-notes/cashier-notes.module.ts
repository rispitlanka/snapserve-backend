import { Module } from '@nestjs/common';
import { CashierNotesController } from './cashier-notes.controller';
import { CashierNotesService } from './cashier-notes.service';

@Module({
  controllers: [CashierNotesController],
  providers: [CashierNotesService],
})
export class CashierNotesModule {}
