export const DEFAULT_EXPENSE_CATEGORY_NAMES = [
  'Cleaning',
  'Default',
  'Installments',
  'Kitchen',
  'Marketing',
  'Staff Salary',
  'Staff Utility',
  'Utility',
] as const;

const LEGACY_EXPENSE_CATEGORY_NAMES: Record<string, string> = {
  CLEANING: 'Cleaning',
  DEFAULT: 'Default',
  INSTALLMENTS: 'Installments',
  KITCHEN: 'Kitchen',
  MARKETING: 'Marketing',
  STAFF_SALARY: 'Staff Salary',
  STAFF_UTILITY: 'Staff Utility',
  UTILITY: 'Utility',
  OTHER: 'Default',
  RENT: 'Installments',
  UTILITIES: 'Utility',
  SALARY: 'Staff Salary',
  TRANSPORT: 'Default',
  MAINTENANCE: 'Default',
  GENERAL: 'Default',
};

export function resolveExpenseCategoryName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return LEGACY_EXPENSE_CATEGORY_NAMES[trimmed.toUpperCase()] ?? trimmed;
}
