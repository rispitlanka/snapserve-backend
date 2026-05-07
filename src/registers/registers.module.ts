import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { RegistersController } from './registers.controller';
import { RegistersService } from './registers.service';

@Module({
  imports: [OrdersModule],
  controllers: [RegistersController],
  providers: [RegistersService],
})
export class RegistersModule {}
