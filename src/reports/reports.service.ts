import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InventoryMovementKind,
  OrderAuditEventType,
  OrderPayMethod,
  OrderPaymentStatus,
  OrderStatus,
  OrderType,
  Prisma,
  PurchasePaymentMethod,
  PurchaseReturnStatus,
  PurchaseSettlementMethod,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { isCreditSettlementPayment } from '../orders/credit-settlement-payment';
import { PrismaService } from '../prisma/prisma.service';
import { CustomerSalesReportQueryDto } from './dto/customer-sales-report-query.dto';
import { InventoryUsageReportQueryDto } from './dto/inventory-usage-report-query.dto';
import { MenuSalesReportQueryDto } from './dto/menu-sales-report-query.dto';
import { ProfitLossReportQueryDto } from './dto/profit-loss-report-query.dto';
import { ExpenseReportQueryDto } from './dto/expense-report-query.dto';
import { PurchaseReportQueryDto } from './dto/purchase-report-query.dto';
import { SalesReportQueryDto } from './dto/sales-report-query.dto';
import { ClosedRegistersReportQueryDto } from './dto/closed-registers-report-query.dto';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private decimalToNumber(
    value: Prisma.Decimal | number | null | undefined,
  ): number {
    return Number(new Prisma.Decimal(value ?? 0).toFixed(2));
  }

  private toDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private parseDateRange(
    startDate: string,
    endDate: string,
  ): { gte: Date; lte: Date } {
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    if (start > end) {
      throw new BadRequestException(
        'startDate must be before or equal to endDate.',
      );
    }

    return { gte: start, lte: end };
  }

  async getSalesReport(actor: AuthUser, query: SalesReportQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const register = await this.prisma.register.findFirst({
      where: { id: query.registerId, restaurantId },
      select: { id: true, name: true },
    });
    if (!register) {
      throw new NotFoundException('Register not found.');
    }

    const sales = await this.prisma.order.findMany({
      where: {
        restaurantId,
        registerId: query.registerId,
        orderType: OrderType.SALE,
        status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
        paymentStatus: {
          in: [OrderPaymentStatus.PAID, OrderPaymentStatus.CREDIT],
        },
        invoiceDate: dateRange,
      },
      include: {
        lines: { include: { addons: true } },
        payments: true,
        extraCharges: true,
        placedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
        waiter: { select: { id: true, name: true } },
        customer: true,
        table: true,
      },
      orderBy: { invoiceDate: 'asc' },
    });

    let totalSales = new Prisma.Decimal(0);
    let totalRefunds = new Prisma.Decimal(0);
    let creditSales = new Prisma.Decimal(0);

    const items = sales.map((s) => {
      const extraChargeAmount = s.extraCharges.reduce(
        (sum, e) => sum.add(new Prisma.Decimal(e.amount.toString())),
        new Prisma.Decimal(0),
      );
      const lineDiscounts = s.lines.reduce(
        (sum, line) => sum.add(new Prisma.Decimal(line.discount.toString())),
        new Prisma.Decimal(0),
      );

      let billDiscountAmount = new Prisma.Decimal(0);
      if (s.billDiscountType === 'PERCENTAGE' && s.billDiscountValue) {
        billDiscountAmount = new Prisma.Decimal(s.billTotal.toString())
          .mul(new Prisma.Decimal(s.billDiscountValue.toString()))
          .div(100);
      } else if (s.billDiscountType === 'AMOUNT' && s.billDiscountValue) {
        billDiscountAmount = new Prisma.Decimal(s.billDiscountValue.toString());
      }

      const discount = lineDiscounts.add(billDiscountAmount);

      totalSales = totalSales.add(new Prisma.Decimal(s.totalAmount.toString()));
      totalRefunds = totalRefunds.add(
        new Prisma.Decimal(s.returnedAmount.toString()),
      );
      if (s.paymentStatus === OrderPaymentStatus.CREDIT) {
        const paidAmount = s.payments.reduce(
          (sum, p) => sum.add(new Prisma.Decimal(p.amount.toString())),
          new Prisma.Decimal(0),
        );
        const unpaid = new Prisma.Decimal(s.totalAmount.toString()).sub(
          paidAmount,
        );
        creditSales = creditSales.add(unpaid);
      }

      return {
        id: s.id,
        invoiceId: s.invoiceId,
        invoiceDate: s.invoiceDate,
        type: s.saleType,
        totalAmount: s.billTotal,
        discount,
        vatAmount: s.vatAmount,
        serviceCharge: s.serviceChargeAmount,
        extraCharge: extraChargeAmount,
        netAmount: s.totalAmount,
        returnedAmount: s.returnedAmount,
        paymentStatus: s.paymentStatus,
        remarks: s.remarks,
        lines: s.lines,
        payments: s.payments,
        extraCharges: s.extraCharges,
        placedBy: s.placedBy,
        receivedBy: s.receivedBy,
        waiter: s.waiter,
        customer: s.customer,
        table: s.table,
      };
    });

    return {
      registerId: register.id,
      registerName: register.name,
      startDate: query.startDate,
      endDate: query.endDate,
      totalOrders: items.length,
      totalSales: this.decimalToNumber(totalSales),
      totalRefunds: this.decimalToNumber(totalRefunds),
      netSales: this.decimalToNumber(totalSales.sub(totalRefunds)),
      creditSales: this.decimalToNumber(creditSales),
      sales: items,
    };
  }

  async getCustomerSalesReport(
    actor: AuthUser,
    query: CustomerSalesReportQueryDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const customer = await this.prisma.customer.findFirst({
      where: { id: query.customerId, restaurantId },
      select: { id: true, name: true, mobileNumber: true },
    });
    if (!customer) {
      throw new NotFoundException('Customer not found.');
    }

    const orders = await this.prisma.order.findMany({
      where: {
        restaurantId,
        customerId: query.customerId,
        status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
        paymentStatus: {
          in: [OrderPaymentStatus.PAID, OrderPaymentStatus.CREDIT],
        },
        invoiceDate: dateRange,
      },
      include: {
        lines: { include: { addons: true } },
        payments: true,
        extraCharges: true,
        placedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
        waiter: { select: { id: true, name: true } },
        register: { select: { id: true, name: true } },
        table: true,
      },
      orderBy: { invoiceDate: 'asc' },
    });

    let totalSales = new Prisma.Decimal(0);
    let totalRefunds = new Prisma.Decimal(0);
    let creditSales = new Prisma.Decimal(0);
    let totalCashPayments = new Prisma.Decimal(0);
    let totalCardPayments = new Prisma.Decimal(0);
    let totalBankPayments = new Prisma.Decimal(0);

    const items = orders.map((o) => {
      const extraChargeAmount = o.extraCharges.reduce(
        (sum, e) => sum.add(new Prisma.Decimal(e.amount.toString())),
        new Prisma.Decimal(0),
      );
      const lineDiscounts = o.lines.reduce(
        (sum, line) => sum.add(new Prisma.Decimal(line.discount.toString())),
        new Prisma.Decimal(0),
      );

      let billDiscountAmount = new Prisma.Decimal(0);
      if (o.billDiscountType === 'PERCENTAGE' && o.billDiscountValue) {
        billDiscountAmount = new Prisma.Decimal(o.billTotal.toString())
          .mul(new Prisma.Decimal(o.billDiscountValue.toString()))
          .div(100);
      } else if (o.billDiscountType === 'AMOUNT' && o.billDiscountValue) {
        billDiscountAmount = new Prisma.Decimal(o.billDiscountValue.toString());
      }

      const discount = lineDiscounts.add(billDiscountAmount);

      totalSales = totalSales.add(new Prisma.Decimal(o.totalAmount.toString()));
      totalRefunds = totalRefunds.add(
        new Prisma.Decimal(o.returnedAmount.toString()),
      );
      if (o.paymentStatus === OrderPaymentStatus.CREDIT) {
        const paidAmount = o.payments.reduce(
          (sum, p) => sum.add(new Prisma.Decimal(p.amount.toString())),
          new Prisma.Decimal(0),
        );
        const unpaid = new Prisma.Decimal(o.totalAmount.toString()).sub(
          paidAmount,
        );
        creditSales = creditSales.add(unpaid);
      }

      for (const p of o.payments) {
        const amount = new Prisma.Decimal(p.amount.toString());
        if (p.method === OrderPayMethod.CASH) {
          totalCashPayments = totalCashPayments.add(amount);
        } else if (p.method === OrderPayMethod.CARD) {
          totalCardPayments = totalCardPayments.add(amount);
        } else if (p.method === OrderPayMethod.BANK) {
          totalBankPayments = totalBankPayments.add(amount);
        }
      }

      return {
        id: o.id,
        invoiceId: o.invoiceId,
        invoiceDate: o.invoiceDate,
        orderType: o.orderType,
        status: o.status,
        saleType: o.saleType,
        totalAmount: o.billTotal,
        discount,
        vatAmount: o.vatAmount,
        serviceCharge: o.serviceChargeAmount,
        extraCharge: extraChargeAmount,
        netAmount: o.totalAmount,
        returnedAmount: o.returnedAmount,
        paymentStatus: o.paymentStatus,
        remarks: o.remarks,
        lines: o.lines,
        payments: o.payments,
        extraCharges: o.extraCharges,
        placedBy: o.placedBy,
        receivedBy: o.receivedBy,
        waiter: o.waiter,
        register: o.register,
        table: o.table,
      };
    });

    return {
      customerId: customer.id,
      customerName: customer.name,
      customerMobile: customer.mobileNumber,
      startDate: query.startDate,
      endDate: query.endDate,
      totalOrders: items.length,
      totalSales: this.decimalToNumber(totalSales),
      totalRefunds: this.decimalToNumber(totalRefunds),
      netSales: this.decimalToNumber(totalSales.sub(totalRefunds)),
      creditSales: this.decimalToNumber(creditSales),
      totalCashPayments: this.decimalToNumber(totalCashPayments),
      totalCardPayments: this.decimalToNumber(totalCardPayments),
      totalBankPayments: this.decimalToNumber(totalBankPayments),
      orders: items,
    };
  }

  private menuSalesOrderFilter(
    restaurantId: string,
    dateRange: { gte: Date; lte: Date },
  ): Prisma.OrderWhereInput {
    return {
      restaurantId,
      orderType: OrderType.SALE,
      status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
      paymentStatus: {
        in: [OrderPaymentStatus.PAID, OrderPaymentStatus.CREDIT],
      },
      invoiceDate: dateRange,
    };
  }

  async getMenuSalesReport(actor: AuthUser, query: MenuSalesReportQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);
    const categoryId = query.categoryId?.trim() ?? '';

    if (!categoryId) {
      return this.getMenuSalesItemsReport(restaurantId, query, dateRange);
    }

    return this.getMenuSalesItemsReport(
      restaurantId,
      query,
      dateRange,
      categoryId,
    );
  }

  private async getMenuSalesItemsReport(
    restaurantId: string,
    query: MenuSalesReportQueryDto,
    dateRange: { gte: Date; lte: Date },
    categoryId?: string,
  ) {
    let category: { id: string; name: string; iconUrl: string | null } | null =
      null;
    if (categoryId) {
      const found = await this.prisma.menuCategory.findFirst({
        where: { id: categoryId, restaurantId },
        select: { id: true, name: true, iconUrl: true },
      });
      if (!found) {
        throw new NotFoundException('Menu category not found.');
      }
      category = found;
    }

    const menuItems = await this.prisma.menuItem.findMany({
      where: {
        restaurantId,
        ...(category ? { categoryId: category.id } : {}),
      },
      select: {
        id: true,
        name: true,
        category: { select: { id: true, name: true, iconUrl: true } },
      },
      orderBy: { name: 'asc' },
    });

    const menuItemIds = menuItems.map((m) => m.id);

    const orderLines = menuItemIds.length
      ? await this.prisma.orderLine.findMany({
          where: {
            menuItemId: { in: menuItemIds },
            order: this.menuSalesOrderFilter(restaurantId, dateRange),
          },
          include: {
            order: { select: { id: true, invoiceId: true, invoiceDate: true } },
          },
          orderBy: { order: { invoiceDate: 'asc' } },
        })
      : [];

    const linesByMenuItem = new Map<string, typeof orderLines>();
    for (const line of orderLines) {
      const existing = linesByMenuItem.get(line.menuItemId);
      if (existing) {
        existing.push(line);
      } else {
        linesByMenuItem.set(line.menuItemId, [line]);
      }
    }

    const items = menuItems
      .map((item) => {
        const lines = linesByMenuItem.get(item.id) ?? [];
        const quantitySold = lines.reduce(
          (sum, l) => sum.add(new Prisma.Decimal(l.quantity.toString())),
          new Prisma.Decimal(0),
        );

        return {
          menuItemId: item.id,
          menuItemName: item.name,
          categoryId: item.category.id,
          categoryName: item.category.name,
          categoryIconUrl: item.category.iconUrl,
          quantitySold: quantitySold.toNumber(),
          sales: lines.map((l) => ({
            orderId: l.order.id,
            invoiceId: l.order.invoiceId,
            invoiceDate: l.order.invoiceDate,
            variantName: l.variantName,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            netAmount: l.netAmount,
          })),
        };
      })
      .filter((item) => item.quantitySold > 0);

    return {
      categoryId: category?.id ?? '',
      categoryName: category?.name ?? 'All Categories',
      categoryIconUrl: category?.iconUrl ?? null,
      startDate: query.startDate,
      endDate: query.endDate,
      items,
    };
  }

  async getInventoryUsageReport(
    actor: AuthUser,
    query: InventoryUsageReportQueryDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const item = await this.prisma.inventoryItem.findFirst({
      where: { id: query.itemId, restaurantId },
      select: { id: true, name: true, unit: true, sku: true },
    });
    if (!item) {
      throw new NotFoundException('Inventory item not found.');
    }

    const movements = await this.prisma.inventoryMovement.findMany({
      where: {
        restaurantId,
        inventoryItemId: item.id,
        kind: InventoryMovementKind.ORDER_USE,
        createdAt: dateRange,
      },
      select: { quantityDelta: true, createdAt: true },
    });

    const usageByDate = new Map<string, Prisma.Decimal>();
    for (const m of movements) {
      const key = this.toDateKey(m.createdAt);
      const used = new Prisma.Decimal(m.quantityDelta.toString()).abs();
      usageByDate.set(
        key,
        (usageByDate.get(key) ?? new Prisma.Decimal(0)).add(used),
      );
    }

    const usage: {
      date: string;
      itemId: string;
      itemName: string;
      quantityUsed: number;
      unit: string;
    }[] = [];
    const cursor = new Date(dateRange.gte);
    while (cursor <= dateRange.lte) {
      const key = this.toDateKey(cursor);
      usage.push({
        date: key,
        itemId: item.id,
        itemName: item.name,
        quantityUsed: (
          usageByDate.get(key) ?? new Prisma.Decimal(0)
        ).toNumber(),
        unit: item.unit,
      });
      cursor.setDate(cursor.getDate() + 1);
    }

    return {
      itemId: item.id,
      itemName: item.name,
      itemSku: item.sku,
      unit: item.unit,
      startDate: query.startDate,
      endDate: query.endDate,
      usage,
    };
  }

  async getProfitAndLossReport(
    actor: AuthUser,
    query: ProfitLossReportQueryDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const [
      salesAgg,
      expensesAgg,
      purchasesAgg,
      creditSettledEvents,
      purchaseCreditSettlementAgg,
      purchaseRefundsAgg,
    ] = await Promise.all([
      this.prisma.order.aggregate({
        where: {
          restaurantId,
          orderType: OrderType.SALE,
          status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
          paymentStatus: {
            in: [OrderPaymentStatus.PAID, OrderPaymentStatus.CREDIT],
          },
          invoiceDate: dateRange,
        },
        _sum: { totalAmount: true, returnedAmount: true },
      }),
      this.prisma.expense.aggregate({
        where: { restaurantId, expenseDate: dateRange },
        _sum: { amount: true },
      }),
      this.prisma.purchase.aggregate({
        where: {
          restaurantId,
          receiveDate: dateRange,
          paymentMethod: PurchasePaymentMethod.CASH,
        },
        _sum: { subTotal: true },
      }),
      this.prisma.orderAuditEvent.findMany({
        where: {
          restaurantId,
          eventType: OrderAuditEventType.CREDIT_SETTLED,
          createdAt: dateRange,
        },
        select: { payload: true },
      }),
      this.prisma.purchasePayment.aggregate({
        where: {
          createdAt: dateRange,
          purchase: {
            restaurantId,
            paymentMethod: PurchasePaymentMethod.CREDIT,
          },
        },
        _sum: { amount: true },
      }),
      // Money the supplier refunded for returned goods, on the return date.
      this.prisma.purchaseReturn.aggregate({
        where: {
          restaurantId,
          status: PurchaseReturnStatus.ACTIVE,
          returnDate: dateRange,
        },
        _sum: { refundAmount: true },
      }),
    ]);

    const grossSales = new Prisma.Decimal(salesAgg._sum.totalAmount ?? 0);
    const totalRefunds = new Prisma.Decimal(salesAgg._sum.returnedAmount ?? 0);
    const totalSales = grossSales.sub(totalRefunds);

    const totalExpenses = new Prisma.Decimal(expensesAgg._sum.amount ?? 0);
    const totalPurchases = new Prisma.Decimal(purchasesAgg._sum.subTotal ?? 0);
    const purchaseRefunds = new Prisma.Decimal(
      purchaseRefundsAgg._sum.refundAmount ?? 0,
    );

    const creditSettlement = creditSettledEvents.reduce((sum, event) => {
      const payload = event.payload as { amount?: number } | null;
      return sum.add(new Prisma.Decimal(payload?.amount ?? 0));
    }, new Prisma.Decimal(0));

    const purchaseCreditSettlement = new Prisma.Decimal(
      purchaseCreditSettlementAgg._sum.amount ?? 0,
    );

    const netProfit = totalSales
      .add(creditSettlement)
      .sub(totalExpenses)
      .sub(totalPurchases)
      .sub(purchaseCreditSettlement)
      .add(purchaseRefunds);

    return {
      startDate: query.startDate,
      endDate: query.endDate,
      totalSales: this.decimalToNumber(totalSales),
      creditSettlement: this.decimalToNumber(creditSettlement),
      purchaseCreditSettlement: this.decimalToNumber(purchaseCreditSettlement),
      totalPurchases: this.decimalToNumber(totalPurchases),
      purchaseRefunds: this.decimalToNumber(purchaseRefunds),
      totalExpenses: this.decimalToNumber(totalExpenses),
      netProfit: this.decimalToNumber(netProfit),
    };
  }

  async getPurchaseReport(actor: AuthUser, query: PurchaseReportQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const whereClause: Prisma.PurchaseItemWhereInput = {
      purchase: {
        restaurantId,
        receiveDate: dateRange,
      },
    };

    if (query.itemId) {
      whereClause.inventoryItemId = query.itemId;
    }

    const purchaseItems = await this.prisma.purchaseItem.findMany({
      where: whereClause,
      include: {
        purchase: {
          select: {
            id: true,
            receiveDate: true,
            paymentMethod: true,
            subTotal: true,
            payments: { select: { amount: true } },
          },
        },
      },
      orderBy: { purchase: { receiveDate: 'asc' } },
    });

    const splitByPurchaseId = new Map<
      string,
      { cash: Prisma.Decimal; credit: Prisma.Decimal; subTotal: Prisma.Decimal }
    >();
    const purchaseSplit = (
      purchase: (typeof purchaseItems)[number]['purchase'],
    ) => {
      const existing = splitByPurchaseId.get(purchase.id);
      if (existing) return existing;

      const subTotal = new Prisma.Decimal(purchase.subTotal.toString());
      const paid = purchase.payments.reduce(
        (sum, payment) =>
          sum.add(new Prisma.Decimal(payment.amount.toString())),
        new Prisma.Decimal(0),
      );
      const cash =
        purchase.paymentMethod === PurchasePaymentMethod.CASH
          ? subTotal
          : paid.lessThan(subTotal)
            ? paid
            : subTotal;
      const split = {
        cash,
        credit: subTotal.sub(cash),
        subTotal,
      };
      splitByPurchaseId.set(purchase.id, split);
      return split;
    };

    let overallTotalAmount = new Prisma.Decimal(0);
    let cashPaidAmount = new Prisma.Decimal(0);
    let creditSettlementAmount = new Prisma.Decimal(0);

    const items = purchaseItems.map((item) => {
      const lineTotal = new Prisma.Decimal(item.total.toString());
      overallTotalAmount = overallTotalAmount.add(lineTotal);

      const split = purchaseSplit(item.purchase);
      if (split.subTotal.gt(0)) {
        const share = lineTotal.div(split.subTotal);
        cashPaidAmount = cashPaidAmount.add(split.cash.mul(share));
        creditSettlementAmount = creditSettlementAmount.add(
          split.credit.mul(share),
        );
      }

      return {
        type: 'PURCHASE' as 'PURCHASE' | 'RETURN',
        itemName: item.itemName,
        date: item.purchase.receiveDate,
        unitPurchased: this.decimalToNumber(item.quantity),
        purchaseRate: this.decimalToNumber(item.purchasePrice),
        total: this.decimalToNumber(item.total),
      };
    });

    // Returns count on their return date, as negative rows. The refunded
    // part reduces cash paid; the part applied to the balance reduces credit.
    const returnLines = await this.prisma.purchaseReturnLine.findMany({
      where: {
        ...(query.itemId ? { inventoryItemId: query.itemId } : {}),
        purchaseReturn: {
          restaurantId,
          status: PurchaseReturnStatus.ACTIVE,
          returnDate: dateRange,
        },
      },
      include: {
        purchaseReturn: {
          select: {
            returnDate: true,
            totalValue: true,
            refundAmount: true,
          },
        },
      },
    });
    for (const line of returnLines) {
      const lineTotal = new Prisma.Decimal(line.total.toString());
      overallTotalAmount = overallTotalAmount.sub(lineTotal);
      const ret = line.purchaseReturn;
      const returnTotal = new Prisma.Decimal(ret.totalValue.toString());
      if (returnTotal.gt(0)) {
        const share = lineTotal.div(returnTotal);
        const refunded = new Prisma.Decimal(ret.refundAmount.toString()).mul(
          share,
        );
        cashPaidAmount = cashPaidAmount.sub(refunded);
        creditSettlementAmount = creditSettlementAmount.sub(
          lineTotal.sub(refunded),
        );
      }
      items.push({
        type: 'RETURN',
        itemName: line.itemName,
        date: ret.returnDate,
        unitPurchased: -this.decimalToNumber(line.quantity),
        purchaseRate: this.decimalToNumber(line.unitPrice),
        total: -this.decimalToNumber(line.total),
      });
    }
    items.sort((a, b) => a.date.getTime() - b.date.getTime());

    return {
      startDate: query.startDate,
      endDate: query.endDate,
      itemId: query.itemId,
      overallTotalAmount: this.decimalToNumber(overallTotalAmount),
      cashPaidAmount: this.decimalToNumber(cashPaidAmount),
      creditSettlementAmount: this.decimalToNumber(creditSettlementAmount),
      items,
    };
  }

  async getExpenseReport(actor: AuthUser, query: ExpenseReportQueryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const dateRange = this.parseDateRange(query.startDate, query.endDate);

    const expenses = await this.prisma.expense.findMany({
      where: {
        restaurantId,
        expenseDate: dateRange,
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      },
      include: {
        category: { select: { id: true, name: true } },
      },
      orderBy: { expenseDate: 'asc' },
    });

    let overallTotalAmount = new Prisma.Decimal(0);
    const items = expenses.map((expense) => {
      overallTotalAmount = overallTotalAmount.add(
        new Prisma.Decimal(expense.amount.toString()),
      );
      return {
        date: expense.expenseDate,
        categoryId: expense.categoryId,
        categoryName: expense.category.name,
        payeeName: expense.payeeName,
        refNo: expense.refNo,
        description: expense.description,
        paymentMethod: expense.paymentMethod,
        amount: this.decimalToNumber(expense.amount),
      };
    });

    return {
      startDate: query.startDate,
      endDate: query.endDate,
      categoryId: query.categoryId,
      overallTotalAmount: this.decimalToNumber(overallTotalAmount),
      items,
    };
  }

  async getClosedRegistersReport(
    actor: AuthUser,
    query: ClosedRegistersReportQueryDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);

    const whereClause: Prisma.RegisterAccountWhereInput = {
      restaurantId,
      closedAt: { not: null },
    };

    if (query.registerId) {
      whereClause.registerId = query.registerId;
    }

    if (query.startDate && query.endDate) {
      const dateRange = this.parseDateRange(query.startDate, query.endDate);
      whereClause.closedAt = {
        gte: dateRange.gte,
        lte: dateRange.lte,
      };
    } else if (query.startDate || query.endDate) {
      throw new BadRequestException(
        'Both startDate and endDate must be provided to filter by date.',
      );
    }

    const accounts = await this.prisma.registerAccount.findMany({
      where: whereClause,
      include: {
        register: { select: { name: true } },
        openedBy: { select: { name: true } },
        closedBy: { select: { name: true } },
        orders: {
          where: {
            orderType: OrderType.SALE,
            status: { in: [OrderStatus.OPEN, OrderStatus.CLOSED] },
          },
          select: {
            totalAmount: true,
            returnedAmount: true,
            paymentStatus: true,
            payments: { select: { method: true, amount: true } },
          },
        },
        payments: {
          where: {
            order: { status: { not: OrderStatus.VOIDED } },
          },
          select: {
            method: true,
            amount: true,
            creditSettlement: true,
          },
        },
        refunds: {
          where: {
            order: { status: { not: OrderStatus.VOIDED } },
          },
          select: {
            method: true,
            amount: true,
          },
        },
        cashMovements: {
          select: {
            type: true,
            amount: true,
          },
        },
        expenses: {
          select: {
            amount: true,
          },
        },
        purchasePayments: {
          select: {
            amount: true,
          },
        },
        purchaseReturns: {
          where: {
            status: PurchaseReturnStatus.ACTIVE,
            refundMethod: PurchaseSettlementMethod.CASH,
          },
          select: { refundAmount: true },
        },
      },
      orderBy: { closedAt: 'desc' },
    });

    if (accounts.length === 0) {
      return [];
    }

    const openedAts = accounts.map((a) => a.openedAt.getTime());
    const closedAts = accounts.map((a) => a.closedAt?.getTime() || Date.now());
    const minOpenedAt = new Date(Math.min(...openedAts));
    const maxClosedAt = new Date(Math.max(...closedAts));

    const pettyCashEntries = await this.prisma.pettyCashEntry.findMany({
      where: {
        restaurantId,
        type: 'REIMBURSEMENT',
        createdAt: {
          gte: minOpenedAt,
          lte: maxClosedAt,
        },
      },
      select: {
        registerId: true,
        amount: true,
        createdAt: true,
      },
    });

    return accounts.map((account) => {
      let cashPayment = new Prisma.Decimal(0);
      let cardPayment = new Prisma.Decimal(0);
      let bankTransfer = new Prisma.Decimal(0);
      let paymentReceived = new Prisma.Decimal(0);
      let totalRefunds = new Prisma.Decimal(0);
      let creditSales = new Prisma.Decimal(0);
      let creditSettlement = new Prisma.Decimal(0);
      let creditSettlementCash = new Prisma.Decimal(0);

      let cashInTotal = new Prisma.Decimal(0);
      let cashOutTotal = new Prisma.Decimal(0);
      let totalExpenses = new Prisma.Decimal(0);
      let totalPurchases = new Prisma.Decimal(0);
      let pettyCashReimbursement = new Prisma.Decimal(0);

      for (const order of account.orders) {
        if (order.paymentStatus === OrderPaymentStatus.CREDIT) {
          const paid = order.payments.reduce(
            (s, p) => s.add(new Prisma.Decimal(p.amount.toString())),
            new Prisma.Decimal(0),
          );
          const outstanding = new Prisma.Decimal(order.totalAmount.toString())
            .sub(new Prisma.Decimal(order.returnedAmount.toString()))
            .sub(paid);
          creditSales = creditSales.add(
            outstanding.lt(0) ? new Prisma.Decimal(0) : outstanding,
          );
        }
      }

      for (const payment of account.payments) {
        const amount = new Prisma.Decimal(payment.amount.toString());
        paymentReceived = paymentReceived.add(amount);
        if (payment.method === OrderPayMethod.CASH) {
          cashPayment = cashPayment.add(amount);
        } else if (payment.method === OrderPayMethod.CARD) {
          cardPayment = cardPayment.add(amount);
        } else if (payment.method === OrderPayMethod.BANK) {
          bankTransfer = bankTransfer.add(amount);
        }

        if (isCreditSettlementPayment(payment)) {
          creditSettlement = creditSettlement.add(amount);
          if (payment.method === OrderPayMethod.CASH) {
            creditSettlementCash = creditSettlementCash.add(amount);
          }
        }
      }

      for (const refund of account.refunds) {
        const amount = new Prisma.Decimal(refund.amount.toString());
        totalRefunds = totalRefunds.add(amount);
        if (refund.method === OrderPayMethod.CASH) {
          cashPayment = cashPayment.sub(amount);
        } else if (refund.method === OrderPayMethod.CARD) {
          cardPayment = cardPayment.sub(amount);
        } else if (refund.method === OrderPayMethod.BANK) {
          bankTransfer = bankTransfer.sub(amount);
        }
      }

      for (const mov of account.cashMovements || []) {
        const amount = new Prisma.Decimal(mov.amount.toString());
        if (mov.type === 'CASH_IN') cashInTotal = cashInTotal.add(amount);
        if (mov.type === 'CASH_OUT') cashOutTotal = cashOutTotal.add(amount);
      }

      for (const exp of account.expenses || []) {
        totalExpenses = totalExpenses.add(
          new Prisma.Decimal(exp.amount.toString()),
        );
      }

      for (const pur of account.purchasePayments || []) {
        totalPurchases = totalPurchases.add(
          new Prisma.Decimal(pur.amount.toString()),
        );
      }

      let purchaseRefundCash = new Prisma.Decimal(0);
      for (const ret of account.purchaseReturns || []) {
        purchaseRefundCash = purchaseRefundCash.add(
          new Prisma.Decimal(ret.refundAmount.toString()),
        );
      }

      const accountPettyCash = pettyCashEntries.filter(
        (pc) =>
          pc.registerId === account.registerId &&
          pc.createdAt >= account.openedAt &&
          pc.createdAt <= (account.closedAt || new Date()),
      );

      for (const pc of accountPettyCash || []) {
        pettyCashReimbursement = pettyCashReimbursement.add(
          new Prisma.Decimal(pc.amount.toString()),
        );
      }

      const openingBalance = new Prisma.Decimal(
        account.openingBalance.toString(),
      );

      // Subtract creditSettlementCash from cashPayment so it only represents standard cash sales in the UI
      cashPayment = cashPayment.sub(creditSettlementCash);

      return {
        id: account.id,
        registerId: account.registerId,
        registerName: account.register.name,
        openedAt: account.openedAt,
        closedAt: account.closedAt,
        openedByName: account.openedBy.name,
        closedByName: account.closedBy?.name ?? null,
        openingBalance: this.decimalToNumber(openingBalance),
        totalCashSales: this.decimalToNumber(cashPayment),
        creditSettlementCash: this.decimalToNumber(creditSettlementCash),
        cashIn: this.decimalToNumber(cashInTotal),
        totalCashPurchases: this.decimalToNumber(totalPurchases),
        purchaseRefundCash: this.decimalToNumber(purchaseRefundCash),
        totalCashExpenses: this.decimalToNumber(totalExpenses),
        pettyCash: this.decimalToNumber(pettyCashReimbursement),
        cashOut: this.decimalToNumber(cashOutTotal),
        closingBalance: this.decimalToNumber(account.closingBalance),
      };
    });
  }
}
