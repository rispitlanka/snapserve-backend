import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync, ValidationError } from 'class-validator';
import { CreateMenuCategoryDto } from './dto/create-menu-category.dto';
import { UpdateMenuCategoryDto } from './dto/update-menu-category.dto';

function formatValidationErrors(errors: ValidationError[]): string {
  return errors
    .flatMap((err) => (err.constraints ? Object.values(err.constraints) : []))
    .join('; ');
}

function parseJsonObject(dataJson: string, label: string): unknown {
  try {
    return JSON.parse(String(dataJson));
  } catch {
    throw new BadRequestException(
      `Field "${label}" must be valid JSON describing the menu category.`,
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
  delete rest.icon;
  delete rest.data;
  return rest;
}

export function parseCreateMenuCategoryFromBody(
  body: Record<string, unknown>,
): CreateMenuCategoryDto {
  const raw = rawFromBody(body);
  const dto = plainToInstance(CreateMenuCategoryDto, raw, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length > 0) {
    throw new BadRequestException(
      `Invalid menu category data: ${formatValidationErrors(errors)}`,
    );
  }
  return dto;
}

export function parseUpdateMenuCategoryFromBody(
  body: Record<string, unknown> | undefined,
): UpdateMenuCategoryDto {
  if (!body || Object.keys(body).length === 0) {
    return {};
  }
  const raw = rawFromBody(body);
  const dto = plainToInstance(UpdateMenuCategoryDto, raw, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
    skipMissingProperties: true,
  });
  if (errors.length > 0) {
    throw new BadRequestException(
      `Invalid menu category update data: ${formatValidationErrors(errors)}`,
    );
  }
  return dto;
}

export function hasUpdateMenuCategoryPayload(
  dto: UpdateMenuCategoryDto,
): boolean {
  return (
    dto.name !== undefined ||
    dto.status !== undefined ||
    dto.iconUrl !== undefined
  );
}
