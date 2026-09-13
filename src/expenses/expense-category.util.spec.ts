import { resolveExpenseCategoryName } from './expense-category.util';

describe('resolveExpenseCategoryName', () => {
  it('maps previous enum values to seeded names', () => {
    expect(resolveExpenseCategoryName('STAFF_SALARY')).toBe('Staff Salary');
    expect(resolveExpenseCategoryName('cleaning')).toBe('Cleaning');
    expect(resolveExpenseCategoryName('GENERAL')).toBe('Default');
  });

  it('keeps custom names', () => {
    expect(resolveExpenseCategoryName('Kitchen supplies')).toBe(
      'Kitchen supplies',
    );
  });
});
