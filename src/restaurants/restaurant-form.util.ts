import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync, ValidationError } from 'class-validator';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';

function formatValidationErrors(
  errors: ValidationError[],
  parent = '',
): string {
  const parts: string[] = [];
  for (const err of errors) {
    const path = parent ? `${parent}.${err.property}` : err.property;
    if (err.constraints) {
      parts.push(...Object.values(err.constraints).map((m) => `${path}: ${m}`));
    }
    if (err.children?.length) {
      parts.push(formatValidationErrors(err.children, path));
    }
  }
  return parts.join('; ');
}

export function parseCreateRestaurantFromDataField(
  dataJson: string,
): CreateRestaurantDto {
  if (
    dataJson === undefined ||
    dataJson === null ||
    String(dataJson).trim() === ''
  ) {
    throw new BadRequestException(
      'Field "data" is required: send a JSON string with id, displayName, restaurantType, and other restaurant fields.',
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(String(dataJson));
  } catch {
    throw new BadRequestException(
      'Field "data" must be valid JSON (object) describing the restaurant.',
    );
  }
  const dto = plainToInstance(CreateRestaurantDto, raw, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length > 0) {
    throw new BadRequestException(
      `Invalid restaurant data: ${formatValidationErrors(errors)}`,
    );
  }
  return dto;
}
