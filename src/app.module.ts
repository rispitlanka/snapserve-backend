import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EmailModule } from './common/email/email.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AdminModule } from './admin/admin.module';
import { AdvancesModule } from './advances/advances.module';
import { AttendanceModule } from './attendance/attendance.module';
import { AssetManagementModule } from './asset-management/asset-management.module';
import { AuthModule } from './auth/auth.module';
import { CashierNotesModule } from './cashier-notes/cashier-notes.module';
import { CustomersModule } from './customers/customers.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { EmployeesModule } from './employees/employees.module';
import { ExpensesModule } from './expenses/expenses.module';
import { InventoryModule } from './inventory/inventory.module';
import { MenuModule } from './menu/menu.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { PurchasesModule } from './purchases/purchases.module';
import { ReportsModule } from './reports/reports.module';
import { RestaurantsModule } from './restaurants/restaurants.module';
import { RegistersModule } from './registers/registers.module';
import { PayrollModule } from './payroll/payroll.module';
import { PettyCashModule } from './petty-cash/petty-cash.module';
import { KeepAliveService } from './keep-alive.service';
import { SuppliersModule } from './suppliers/suppliers.module';
import { TablesModule } from './tables/tables.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    EmailModule,
    PrismaModule,
    AdminModule,
    AuthModule,
    RestaurantsModule,
    UsersModule,
    CustomersModule,
    CashierNotesModule,
    SuppliersModule,
    InventoryModule,
    MenuModule,
    PurchasesModule,
    ExpensesModule,
    OrdersModule,
    RegistersModule,
    PettyCashModule,
    TablesModule,
    AssetManagementModule,
    DashboardModule,
    EmployeesModule,
    AttendanceModule,
    AdvancesModule,
    PayrollModule,
    ReportsModule,
  ],
  controllers: [AppController],
  providers: [AppService, KeepAliveService],
})
export class AppModule {}
