import { Prisma } from '@prisma/client';
import { DEFAULT_EXPENSE_CATEGORY_NAMES } from '../expenses/expense-category.util';

/**
 * Expense categories the payroll module books into. Created on first use and
 * remembered in PayrollSettings, so a rename on the Expenses page keeps
 * working. If the restaurant already has a category with the same name
 * (any case), that one is reused.
 */
export type PayrollCategoryKind = 'advance' | 'salary' | 'epfEtf';

export const PAYROLL_CATEGORY_NAMES: Record<PayrollCategoryKind, string> = {
  advance: 'Salary advances',
  salary: 'Salaries',
  epfEtf: 'EPF & ETF',
};

const SETTINGS_FIELD = {
  advance: 'advanceCategoryId',
  salary: 'salaryCategoryId',
  epfEtf: 'epfEtfCategoryId',
} as const satisfies Record<PayrollCategoryKind, string>;

type Tx = Pick<Prisma.TransactionClient, 'payrollSettings' | 'expenseCategory'>;

export const resolvePayrollCategoryId = async (
  tx: Tx,
  restaurantId: string,
  kind: PayrollCategoryKind,
): Promise<string> => {
  const field = SETTINGS_FIELD[kind];
  const settings = await tx.payrollSettings.upsert({
    where: { restaurantId },
    create: { restaurantId },
    update: {},
  });

  const remembered = settings[field];
  if (remembered) {
    const exists = await tx.expenseCategory.findFirst({
      where: { id: remembered, restaurantId },
      select: { id: true },
    });
    if (exists) return exists.id;
  }

  // The Expenses module seeds its defaults only when a restaurant has no
  // categories at all; seed them here first so payroll creating the first
  // category doesn't stop them appearing.
  const count = await tx.expenseCategory.count({ where: { restaurantId } });
  if (count === 0) {
    await tx.expenseCategory.createMany({
      data: DEFAULT_EXPENSE_CATEGORY_NAMES.map((name) => ({
        restaurantId,
        name,
      })),
      skipDuplicates: true,
    });
  }

  const name = PAYROLL_CATEGORY_NAMES[kind];
  const category =
    (await tx.expenseCategory.findFirst({
      where: { restaurantId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    })) ??
    (await tx.expenseCategory.create({
      data: { restaurantId, name },
      select: { id: true },
    }));

  await tx.payrollSettings.update({
    where: { restaurantId },
    data: { [field]: category.id },
  });
  return category.id;
};

/** Expense paymentMethod for each way money leaves the business. */
export const PAYMENT_METHOD_FOR_SOURCE = {
  REGISTER_CASH: 'CASH',
  BANK: 'BANK_TRANSFER',
  OTHER: 'OTHER',
} as const;
