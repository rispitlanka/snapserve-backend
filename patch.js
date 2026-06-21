const fs = require('fs');
const file = 'src/orders/orders.service.ts';
let code = fs.readFileSync(file, 'utf8');

const mapFunction = `  private mapSaleRow(s: any) {
    const extraChargeAmount = s.extraCharges.reduce(
      (sum: any, e: any) => sum.add(new Prisma.Decimal(e.amount.toString())),
      new Prisma.Decimal(0),
    );
    const lineDiscounts = s.lines.reduce(
      (sum: any, line: any) => sum.add(new Prisma.Decimal(line.discount.toString())),
      new Prisma.Decimal(0)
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
    return {
      id: s.id,
      invoiceId: s.invoiceId,
      invoiceDate: s.invoiceDate,
      type: s.saleType,
      totalAmount: s.billTotal,
      discount,
      vatAmount: s.vatAmount,
      serviceCharge: s.serviceChargePercent,
      extraCharge: extraChargeAmount,
      netAmount: s.totalAmount,
      returnedAmount: s.returnedAmount,
      status: s.status,
      remarks: s.remarks,
      order: {
        lines: s.lines,
        payments: s.payments,
        extraCharges: s.extraCharges,
        placedBy: s.placedBy,
        receivedBy: s.receivedBy,
        waiter: s.waiter,
        customer: s.customer,
        register: s.register,
        table: s.table,
        paymentStatus: s.paymentStatus,
      },
    };
  }`;

// Inject mapSaleRow at line 1058
const lines = code.split('\n');
const listByIndex = lines.findIndex(l => l.includes('listByAccountId(registerAccountId: string, restaurantId: string) {'));

lines.splice(listByIndex, 0, mapFunction, '');

code = lines.join('\n');

// Update listByAccountId
code = code.replace(
`  listByAccountId(registerAccountId: string, restaurantId: string) {
    return this.prisma.order.findMany({
      where: { registerAccountId, restaurantId },
      include: this.orderInclude,
      orderBy: { createdAt: 'desc' },
    });
  }`,
`  async listByAccountId(registerAccountId: string, restaurantId: string) {
    const sales = await this.prisma.order.findMany({
      where: { registerAccountId, restaurantId },
      include: this.orderInclude,
      orderBy: { createdAt: 'desc' },
    });
    return sales.map(this.mapSaleRow.bind(this));
  }`);

// Update listSales
const listSalesMatch = `    return sales.map((s) => {
      const extraChargeAmount = s.extraCharges.reduce(
        (sum, e) => sum.add(new Prisma.Decimal(e.amount.toString())),
        new Prisma.Decimal(0),
      );
      const lineDiscounts = s.lines.reduce(
        (sum, line) => sum.add(new Prisma.Decimal(line.discount.toString())),
        new Prisma.Decimal(0)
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
      return {
        id: s.id,
        invoiceId: s.invoiceId,
        invoiceDate: s.invoiceDate,
        type: s.saleType,
        totalAmount: s.billTotal,
        discount,
        vatAmount: s.vatAmount,
        serviceCharge: s.serviceChargePercent,
        extraCharge: extraChargeAmount,
        netAmount: s.totalAmount,
        returnedAmount: s.returnedAmount,
        status: s.status,
        remarks: s.remarks,
        order: {
          lines: s.lines,
          payments: s.payments,
          extraCharges: s.extraCharges,
          placedBy: s.placedBy,
          receivedBy: s.receivedBy,
          waiter: s.waiter,
          customer: s.customer,
          register: s.register,
          table: s.table,
          paymentStatus: s.paymentStatus,
        },
      };
    });`;

code = code.replace(listSalesMatch, `    return sales.map(this.mapSaleRow.bind(this));`);

fs.writeFileSync(file, code);
