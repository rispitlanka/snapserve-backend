import {
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PrintSettingType } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { UpdateLoyaltySettingsDto } from './dto/update-loyalty-settings.dto';
import { UpdatePosSettingsDto } from './dto/update-pos-settings.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { UpdateRestaurantProfileDto } from './dto/update-restaurant-profile.dto';
import { PrintTemplateType } from './dto/print-template-type.enum';
import { UpsertPrintSettingsDto } from './dto/upsert-print-settings.dto';
import {
  CreateDeliveryZoneDto,
  UpdateDeliveryZoneDto,
} from './dto/create-delivery-zone.dto';
import { UpdateDeliverySettingsDto } from './dto/update-delivery-settings.dto';
import {
  assertRestaurantPin,
  formatDeliveryZone,
  normalizeZonePoints,
} from './delivery-zone.util';

@Injectable()
export class RestaurantsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  getMe(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        name: true,
        restaurantType: true,
        logoUrl: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        province: true,
        postalCode: true,
        country: true,
        email: true,
        website: true,
        mobileNumber: true,
        businessRegistrationNumber: true,
        taxId: true,
        isActive: true,
        loyaltyEnabled: true,
        loyaltyMargin: true,
        loyaltyPercentage: true,
        brandColor: true,
        imagePreviewOnPosScreen: true,
        serviceChargeEnabled: true,
        serviceChargeType: true,
        serviceChargeValue: true,
        deliveryEnabled: true,
        deliveryLat: true,
        deliveryLng: true,
        defaultBillPrintType: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async create(dto: CreateRestaurantDto) {
    try {
      return await this.prisma.restaurant.create({
        data: {
          id: dto.id,
          name: dto.displayName,
          restaurantType: dto.restaurantType,
          logoUrl: dto.logoUrl ?? null,
          addressLine1: dto.addressLine1 ?? null,
          addressLine2: dto.addressLine2 ?? null,
          city: dto.city ?? null,
          province: dto.province ?? null,
          postalCode: dto.postalCode ?? null,
          country: dto.country ?? null,
          mobileNumber: dto.mobileNumber ?? null,
          email: dto.email ?? null,
          website: dto.website ?? null,
          businessRegistrationNumber: dto.businessRegistrationNumber ?? null,
          taxId: dto.taxId ?? null,
          isActive: dto.isActive ?? true,
          brandColor: dto.brandColor ?? null,
          imagePreviewOnPosScreen: dto.imagePreviewOnPosScreen ?? true,
          ...(dto.serviceChargeEnabled !== undefined
            ? { serviceChargeEnabled: dto.serviceChargeEnabled }
            : {}),
          ...(dto.serviceChargeType !== undefined
            ? { serviceChargeType: dto.serviceChargeType }
            : {}),
          ...(dto.serviceChargeValue !== undefined
            ? {
                serviceChargeValue: new Prisma.Decimal(
                  dto.serviceChargeValue.toFixed(2),
                ),
              }
            : {}),
          ...(dto.defaultBillPrintType !== undefined
            ? { defaultBillPrintType: dto.defaultBillPrintType }
            : {}),
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A restaurant with this id already exists. Choose a different id.',
        );
      }
      throw error;
    }
  }

  list() {
    return this.prisma.restaurant.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(id: string, dto: UpdateRestaurantDto) {
    const existing = await this.prisma.restaurant.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Restaurant not found.');
    }

    return this.prisma.restaurant.update({
      where: { id },
      data: {
        ...(dto.displayName !== undefined ? { name: dto.displayName } : {}),
        ...(dto.restaurantType !== undefined
          ? { restaurantType: dto.restaurantType }
          : {}),
        ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
        ...(dto.addressLine1 !== undefined
          ? { addressLine1: dto.addressLine1 }
          : {}),
        ...(dto.addressLine2 !== undefined
          ? { addressLine2: dto.addressLine2 }
          : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.province !== undefined ? { province: dto.province } : {}),
        ...(dto.postalCode !== undefined ? { postalCode: dto.postalCode } : {}),
        ...(dto.country !== undefined ? { country: dto.country } : {}),
        ...(dto.mobileNumber !== undefined
          ? { mobileNumber: dto.mobileNumber }
          : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.website !== undefined ? { website: dto.website } : {}),
        ...(dto.businessRegistrationNumber !== undefined
          ? { businessRegistrationNumber: dto.businessRegistrationNumber }
          : {}),
        ...(dto.taxId !== undefined ? { taxId: dto.taxId } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.brandColor !== undefined ? { brandColor: dto.brandColor } : {}),
        ...(dto.imagePreviewOnPosScreen !== undefined
          ? { imagePreviewOnPosScreen: dto.imagePreviewOnPosScreen }
          : {}),
        ...(dto.serviceChargeEnabled !== undefined
          ? { serviceChargeEnabled: dto.serviceChargeEnabled }
          : {}),
        ...(dto.serviceChargeType !== undefined
          ? { serviceChargeType: dto.serviceChargeType }
          : {}),
        ...(dto.serviceChargeValue !== undefined
          ? {
              serviceChargeValue: new Prisma.Decimal(
                dto.serviceChargeValue.toFixed(2),
              ),
            }
          : {}),
      },
    });
  }

  async updateProfile(actor: AuthUser, dto: UpdateRestaurantProfileDto) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { id: true, deliveryLat: true, deliveryLng: true },
    });
    if (!existing) {
      throw new NotFoundException('Restaurant not found.');
    }

    const nextLat =
      dto.deliveryLat !== undefined ? dto.deliveryLat : existing.deliveryLat;
    const nextLng =
      dto.deliveryLng !== undefined ? dto.deliveryLng : existing.deliveryLng;
    assertRestaurantPin(nextLat, nextLng);

    return this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: {
        ...(dto.displayName !== undefined
          ? { name: dto.displayName }
          : dto.name !== undefined
            ? { name: dto.name }
            : {}),
        ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
        ...(dto.addressLine1 !== undefined
          ? { addressLine1: dto.addressLine1 }
          : {}),
        ...(dto.addressLine2 !== undefined
          ? { addressLine2: dto.addressLine2 }
          : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.province !== undefined ? { province: dto.province } : {}),
        ...(dto.postalCode !== undefined ? { postalCode: dto.postalCode } : {}),
        ...(dto.country !== undefined ? { country: dto.country } : {}),
        ...(dto.mobileNumber !== undefined
          ? { mobileNumber: dto.mobileNumber }
          : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.website !== undefined ? { website: dto.website } : {}),
        ...(dto.brandColor !== undefined ? { brandColor: dto.brandColor } : {}),
        ...(dto.imagePreviewOnPosScreen !== undefined
          ? { imagePreviewOnPosScreen: dto.imagePreviewOnPosScreen }
          : {}),
        ...(dto.serviceChargeEnabled !== undefined
          ? { serviceChargeEnabled: dto.serviceChargeEnabled }
          : {}),
        ...(dto.serviceChargeType !== undefined
          ? { serviceChargeType: dto.serviceChargeType }
          : {}),
        ...(dto.serviceChargeValue !== undefined
          ? {
              serviceChargeValue: new Prisma.Decimal(
                dto.serviceChargeValue.toFixed(2),
              ),
            }
          : {}),
        ...(dto.deliveryLat !== undefined
          ? { deliveryLat: dto.deliveryLat }
          : {}),
        ...(dto.deliveryLng !== undefined
          ? { deliveryLng: dto.deliveryLng }
          : {}),
        ...(dto.defaultBillPrintType !== undefined
          ? { defaultBillPrintType: dto.defaultBillPrintType }
          : {}),
      },
    });
  }

  async getLoyaltySettings(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        loyaltyEnabled: true,
        loyaltyMargin: true,
        loyaltyPercentage: true,
      },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }

    return {
      restaurantId: restaurant.id,
      loyaltyEnabled: restaurant.loyaltyEnabled,
      loyaltyMargin: restaurant.loyaltyMargin,
      loyaltyPercentage: restaurant.loyaltyPercentage,
    };
  }

  async saveTemplate(
    actor: AuthUser,
    type: PrintTemplateType,
    htmlContent: string,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const data =
      type === PrintTemplateType.KOT
        ? { kotTemplate: htmlContent }
        : { billTemplate: htmlContent };
    const select =
      type === PrintTemplateType.KOT
        ? { id: true, kotTemplate: true }
        : { id: true, billTemplate: true };
    return this.prisma.restaurant.update({
      where: { id: restaurantId },
      data,
      select,
    });
  }

  async getTemplate(actor: AuthUser, type: PrintTemplateType) {
    const restaurantId = this.requireRestaurant(actor);
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { kotTemplate: true, billTemplate: true },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }

    const restaurantTemplate =
      type === PrintTemplateType.KOT
        ? restaurant.kotTemplate
        : restaurant.billTemplate;

    if (restaurantTemplate) {
      return { type, htmlContent: restaurantTemplate, source: 'restaurant' };
    }

    const config = await this.prisma.systemConfig.findUnique({
      where: { id: 'global' },
      select: { kotTemplate: true, billTemplate: true },
    });

    const globalTemplate =
      type === PrintTemplateType.KOT
        ? config?.kotTemplate
        : config?.billTemplate;

    if (!globalTemplate) {
      throw new NotFoundException(`No ${type} template has been configured.`);
    }

    return { type, htmlContent: globalTemplate, source: 'global' };
  }

  async getPrintSettings(actor: AuthUser, type: PrintSettingType) {
    const restaurantId = this.requireRestaurant(actor);
    const record = await this.prisma.printSetting.findUnique({
      where: { restaurantId_type: { restaurantId, type } },
    });
    if (!record) {
      throw new NotFoundException(`No ${type} print settings found.`);
    }
    return {
      restaurant_id: record.restaurantId,
      type: record.type,
      settings: record.settings,
      updated_at: record.updatedAt,
    };
  }

  async upsertPrintSettings(
    actor: AuthUser,
    type: PrintSettingType,
    dto: UpsertPrintSettingsDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const settings = dto.settings as Prisma.InputJsonValue;
    const record = await this.prisma.printSetting.upsert({
      where: { restaurantId_type: { restaurantId, type } },
      create: { restaurantId, type, settings },
      update: { settings },
    });
    return {
      restaurant_id: record.restaurantId,
      type: record.type,
      settings: record.settings,
      updated_at: record.updatedAt,
    };
  }

  async getDeliverySettings(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        deliveryEnabled: true,
        deliveryLat: true,
        deliveryLng: true,
        deliveryZones: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }

    return {
      restaurantId: restaurant.id,
      deliveryEnabled: restaurant.deliveryEnabled,
      deliveryLat: restaurant.deliveryLat,
      deliveryLng: restaurant.deliveryLng,
      zones: restaurant.deliveryZones.map(formatDeliveryZone),
    };
  }

  async updateDeliverySettings(
    actor: AuthUser,
    dto: UpdateDeliverySettingsDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        deliveryEnabled: true,
        deliveryLat: true,
        deliveryLng: true,
      },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }

    const nextLat =
      dto.deliveryLat !== undefined ? dto.deliveryLat : restaurant.deliveryLat;
    const nextLng =
      dto.deliveryLng !== undefined ? dto.deliveryLng : restaurant.deliveryLng;
    assertRestaurantPin(nextLat, nextLng);

    const nextEnabled =
      dto.deliveryEnabled !== undefined
        ? dto.deliveryEnabled
        : restaurant.deliveryEnabled;
    if (nextEnabled && (nextLat == null || nextLng == null)) {
      throw new BadRequestException(
        'Set the restaurant map location (deliveryLat and deliveryLng) before enabling delivery.',
      );
    }

    return this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: {
        ...(dto.deliveryEnabled !== undefined
          ? { deliveryEnabled: dto.deliveryEnabled }
          : {}),
        ...(dto.deliveryLat !== undefined
          ? { deliveryLat: dto.deliveryLat }
          : {}),
        ...(dto.deliveryLng !== undefined
          ? { deliveryLng: dto.deliveryLng }
          : {}),
      },
      select: {
        id: true,
        deliveryEnabled: true,
        deliveryLat: true,
        deliveryLng: true,
      },
    });
  }

  async createDeliveryZone(actor: AuthUser, dto: CreateDeliveryZoneDto) {
    const restaurantId = this.requireRestaurant(actor);
    const points = normalizeZonePoints(dto.points, { requireClosed: true });
    try {
      const zone = await this.prisma.deliveryZone.create({
        data: {
          restaurantId,
          name: dto.name.trim(),
          deliveryAmount: new Prisma.Decimal(dto.deliveryAmount.toFixed(2)),
          points: points as Prisma.InputJsonValue,
        },
      });
      return formatDeliveryZone(zone);
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A delivery zone with this name already exists for this restaurant.',
        );
      }
      throw error;
    }
  }

  async updateDeliveryZone(
    actor: AuthUser,
    id: string,
    dto: UpdateDeliveryZoneDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.deliveryZone.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Delivery zone not found.');
    }

    if (
      dto.name === undefined &&
      dto.deliveryAmount === undefined &&
      dto.points === undefined
    ) {
      throw new BadRequestException(
        'Send at least one of: name, deliveryAmount, or points.',
      );
    }

    try {
      const zone = await this.prisma.deliveryZone.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.deliveryAmount !== undefined
            ? {
                deliveryAmount: new Prisma.Decimal(
                  dto.deliveryAmount.toFixed(2),
                ),
              }
            : {}),
          ...(dto.points !== undefined
            ? {
                points: normalizeZonePoints(dto.points, {
                  requireClosed: true,
                }) as Prisma.InputJsonValue,
              }
            : {}),
        },
      });
      return formatDeliveryZone(zone);
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A delivery zone with this name already exists for this restaurant.',
        );
      }
      throw error;
    }
  }

  async deleteDeliveryZone(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.deliveryZone.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Delivery zone not found.');
    }

    await this.prisma.deliveryZone.delete({ where: { id } });
    return { id, deleted: true };
  }

  async updateLoyaltySettings(actor: AuthUser, dto: UpdateLoyaltySettingsDto) {
    const restaurantId = this.requireRestaurant(actor);
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { id: true },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }

    return this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: {
        loyaltyEnabled: dto.loyaltyEnabled,
        loyaltyMargin: new Prisma.Decimal(dto.loyaltyMargin.toFixed(2)),
        loyaltyPercentage: new Prisma.Decimal(dto.loyaltyPercentage.toFixed(2)),
      },
      select: {
        id: true,
        loyaltyEnabled: true,
        loyaltyMargin: true,
        loyaltyPercentage: true,
      },
    });
  }

  async getPosSettings(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { defaultBillPrintType: true },
    });
    if (!restaurant) {
      throw new NotFoundException('Restaurant not found.');
    }
    return {
      defaultBillPrintType: restaurant.defaultBillPrintType,
    };
  }

  async updatePosSettings(actor: AuthUser, dto: UpdatePosSettingsDto) {
    const restaurantId = this.requireRestaurant(actor);
    const updated = await this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: {
        defaultBillPrintType: dto.defaultBillPrintType,
      },
      select: { defaultBillPrintType: true },
    });
    return {
      defaultBillPrintType: updated.defaultBillPrintType,
    };
  }
}
