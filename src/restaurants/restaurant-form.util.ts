import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync, ValidationError } from 'class-validator';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { UpdateRestaurantProfileDto } from './dto/update-restaurant-profile.dto';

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

function parseJsonObject(dataJson: string, label: string): unknown {
  try {
    return JSON.parse(String(dataJson));
  } catch {
    throw new BadRequestException(
      `Field "${label}" must be valid JSON (object) describing the restaurant.`,
    );
  }
}

function rawFromBody(body: Record<string, unknown>): unknown {
  if (typeof body.data === 'string' && body.data.trim()) {
    return parseJsonObject(body.data, 'data');
  }
  if (body.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
    return body.data;
  }
  const rest = { ...body };
  delete rest.logo;
  delete rest.data;
  return rest;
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
  const raw = parseJsonObject(String(dataJson), 'data');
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

export function parseUpdateRestaurantProfileFromBody(
  body: Record<string, unknown> | undefined,
): UpdateRestaurantProfileDto {
  if (!body || Object.keys(body).length === 0) {
    return {};
  }
  const raw = rawFromBody(body);
  const dto = plainToInstance(UpdateRestaurantProfileDto, raw, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: false,
    skipMissingProperties: true,
  });
  if (errors.length > 0) {
    throw new BadRequestException(
      `Invalid restaurant profile data: ${formatValidationErrors(errors)}`,
    );
  }
  return dto;
}

export function parseUpdateRestaurantFromBody(
  body: Record<string, unknown> | undefined,
): UpdateRestaurantDto {
  if (!body || Object.keys(body).length === 0) {
    return {};
  }
  const raw = rawFromBody(body);
  const dto = plainToInstance(UpdateRestaurantDto, raw, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
    skipMissingProperties: true,
  });
  if (errors.length > 0) {
    throw new BadRequestException(
      `Invalid restaurant update data: ${formatValidationErrors(errors)}`,
    );
  }
  return dto;
}

export function hasUpdateRestaurantProfilePayload(
  dto: UpdateRestaurantProfileDto,
): boolean {
  return (
    dto.displayName !== undefined ||
    dto.name !== undefined ||
    dto.logoUrl !== undefined ||
    dto.addressLine1 !== undefined ||
    dto.addressLine2 !== undefined ||
    dto.city !== undefined ||
    dto.province !== undefined ||
    dto.postalCode !== undefined ||
    dto.country !== undefined ||
    dto.mobileNumber !== undefined ||
    dto.email !== undefined ||
    dto.website !== undefined ||
    dto.brandColor !== undefined ||
    dto.imagePreviewOnPosScreen !== undefined ||
    dto.serviceChargeEnabled !== undefined ||
    dto.serviceChargeType !== undefined ||
    dto.serviceChargeValue !== undefined ||
    dto.defaultBillPrintType !== undefined ||
    dto.deliveryLat !== undefined ||
    dto.deliveryLng !== undefined
  );
}

export function hasUpdateRestaurantPayload(dto: UpdateRestaurantDto): boolean {
  return (
    dto.displayName !== undefined ||
    dto.restaurantType !== undefined ||
    dto.logoUrl !== undefined ||
    dto.addressLine1 !== undefined ||
    dto.addressLine2 !== undefined ||
    dto.city !== undefined ||
    dto.province !== undefined ||
    dto.postalCode !== undefined ||
    dto.country !== undefined ||
    dto.mobileNumber !== undefined ||
    dto.email !== undefined ||
    dto.website !== undefined ||
    dto.businessRegistrationNumber !== undefined ||
    dto.taxId !== undefined ||
    dto.isActive !== undefined ||
    dto.brandColor !== undefined ||
    dto.imagePreviewOnPosScreen !== undefined ||
    dto.serviceChargeEnabled !== undefined ||
    dto.serviceChargeType !== undefined ||
    dto.serviceChargeValue !== undefined
  );
}
