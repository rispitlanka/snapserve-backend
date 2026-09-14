/** Shared class-transformer helpers that keep return types as `unknown` for ESLint. */

export function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export function trimLowerString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

export function emptyStringToUndefined(value: unknown): unknown {
  return value === '' || value === undefined || value === null
    ? undefined
    : value;
}
