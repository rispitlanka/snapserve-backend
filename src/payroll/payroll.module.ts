import { Module } from '@nestjs/common';
import { PayrollReportsController } from './payroll-reports.controller';
import { PayrollReportsService } from './payroll-reports.service';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';

@Module({
  controllers: [PayrollController, PayrollReportsController],
  providers: [PayrollService, PayrollReportsService],
  exports: [PayrollService],
})
export class PayrollModule {}
