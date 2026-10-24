import { Module } from '@nestjs/common';
import { PurchasesController } from './purchases.controller';
import { PurchaseReturnsService } from './purchase-returns.service';
import { PurchasesService } from './purchases.service';

@Module({
  controllers: [PurchasesController],
  providers: [PurchasesService, PurchaseReturnsService],
})
export class PurchasesModule {}
