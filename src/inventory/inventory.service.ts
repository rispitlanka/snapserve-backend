import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InventoryMovementKind, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { AdjustInventoryStockDto } from './dto/adjust-inventory-stock.dto';
import { CreateBrandDto } from './dto/create-brand.dto';
import { CreateItemCategoryDto } from './dto/create-category.dto';
import { CreateInventoryItemDto } from './dto/create-inventory-item.dto';
import { CreateItemSubCategoryDto } from './dto/create-sub-category.dto';

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  private includeItemRelations = {
    category: true,
    subCategory: true,
    brand: true,
  } satisfies Prisma.InventoryItemInclude;

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  async createCategory(actor: AuthUser, dto: CreateItemCategoryDto) {
    const restaurantId = this.requireRestaurant(actor);
    try {
      return await this.prisma.itemCategory.create({
        data: { restaurantId, name: dto.name },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A category with this name already exists for this restaurant.',
        );
      }
      throw error;
    }
  }

  listCategories(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.itemCategory.findMany({
      where: { restaurantId },
      orderBy: { name: 'asc' },
    });
  }

  async createSubCategory(actor: AuthUser, dto: CreateItemSubCategoryDto) {
    const restaurantId = this.requireRestaurant(actor);
    const parent = await this.prisma.itemCategory.findFirst({
      where: { id: dto.categoryId, restaurantId },
    });
    if (!parent) {
      throw new NotFoundException('Category not found for this restaurant.');
    }
    try {
      return await this.prisma.itemSubCategory.create({
        data: {
          restaurantId,
          categoryId: dto.categoryId,
          name: dto.name,
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A sub-category with this name already exists under this category.',
        );
      }
      throw error;
    }
  }

  listSubCategories(actor: AuthUser, categoryId?: string) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.itemSubCategory.findMany({
      where: {
        restaurantId,
        ...(categoryId ? { categoryId } : {}),
      },
      orderBy: { name: 'asc' },
    });
  }

  async createBrand(actor: AuthUser, dto: CreateBrandDto) {
    const restaurantId = this.requireRestaurant(actor);
    try {
      return await this.prisma.brand.create({
        data: { restaurantId, name: dto.name },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A brand with this name already exists for this restaurant.',
        );
      }
      throw error;
    }
  }

  listBrands(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.brand.findMany({
      where: { restaurantId },
      orderBy: { name: 'asc' },
    });
  }

  async createItem(actor: AuthUser, dto: CreateInventoryItemDto) {
    const restaurantId = this.requireRestaurant(actor);
    const alertEnabled = dto.alertEnabled ?? false;
    if (alertEnabled && dto.minStock === undefined) {
      throw new BadRequestException(
        'minStock is required when alertEnabled is true.',
      );
    }
    if (!alertEnabled && dto.minStock !== undefined) {
      throw new BadRequestException(
        'minStock is only allowed when alertEnabled is true.',
      );
    }

    const [category, sub, brand] = await Promise.all([
      this.prisma.itemCategory.findFirst({
        where: { id: dto.categoryId, restaurantId },
      }),
      dto.subCategoryId
        ? this.prisma.itemSubCategory.findFirst({
            where: { id: dto.subCategoryId, restaurantId },
          })
        : Promise.resolve(null),
      dto.brandId
        ? this.prisma.brand.findFirst({
            where: { id: dto.brandId, restaurantId },
          })
        : Promise.resolve(null),
    ]);
    if (!category) {
      throw new NotFoundException('Category not found.');
    }
    if (dto.subCategoryId && !sub) {
      throw new NotFoundException('Sub-category not found.');
    }
    if (sub && sub.categoryId !== category.id) {
      throw new BadRequestException(
        'Sub-category does not belong to the selected category.',
      );
    }
    if (dto.brandId && !brand) {
      throw new NotFoundException('Brand not found.');
    }

    try {
      return await this.prisma.inventoryItem.create({
        data: {
          id: dto.id,
          restaurantId,
          sku: dto.sku ?? null,
          name: dto.name,
          categoryId: dto.categoryId,
          subCategoryId: dto.subCategoryId ?? null,
          brandId: dto.brandId ?? null,
          unit: dto.unit,
          alertEnabled,
          minStock:
            alertEnabled && dto.minStock !== undefined
              ? new Prisma.Decimal(dto.minStock)
              : null,
          expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : null,
        },
        include: this.includeItemRelations,
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = (error.meta?.target as string[] | undefined) ?? [];
        if (target.includes('id') && target.length === 1) {
          throw new ConflictException(
            'An inventory item with this id already exists. Choose a different id.',
          );
        }
        if (target.includes('sku')) {
          throw new ConflictException(
            'An inventory item with this SKU already exists for this restaurant.',
          );
        }
        throw new ConflictException(
          'An inventory item with this name already exists for this restaurant.',
        );
      }
      throw error;
    }
  }

  listItems(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.inventoryItem.findMany({
      where: { restaurantId },
      include: this.includeItemRelations,
      orderBy: { name: 'asc' },
    });
  }

  listAlertItems(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.inventoryItem
      .findMany({
        where: {
          restaurantId,
          alertEnabled: true,
          minStock: { not: null },
          currentStock: { lte: this.prisma.inventoryItem.fields.minStock },
        },
        include: this.includeItemRelations,
        orderBy: [{ currentStock: 'asc' }, { name: 'asc' }],
      })
      .then((items) =>
        items.map((item) => ({
          ...item,
          alertTriggered: true,
          shortage:
            item.minStock === null
              ? new Prisma.Decimal(0)
              : new Prisma.Decimal(item.minStock.toString()).sub(
                  new Prisma.Decimal(item.currentStock.toString()),
                ),
        })),
      );
  }

  async adjustStock(
    actor: AuthUser,
    inventoryItemId: string,
    dto: AdjustInventoryStockDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    if (dto.count <= 0) {
      throw new BadRequestException('count must be greater than zero.');
    }

    const item = await this.prisma.inventoryItem.findFirst({
      where: { id: inventoryItemId, restaurantId },
      select: { id: true, name: true, currentStock: true },
    });
    if (!item) {
      throw new NotFoundException('Inventory item not found.');
    }

    const count = new Prisma.Decimal(dto.count);
    const direction = dto.direction ?? 'DEDUCT';
    const adding = direction === 'ADD';
    const currentStock = new Prisma.Decimal(item.currentStock.toString());
    const quantityDelta = adding ? count : count.mul(-1);
    const nextStock = currentStock.add(quantityDelta);
    if (nextStock.lessThan(0)) {
      throw new BadRequestException(
        'Deduction is larger than the current stock.',
      );
    }
    const description = `manual-adjustment: ${dto.reason.trim()}`;

    const [updated] = await this.prisma.$transaction([
      this.prisma.inventoryItem.update({
        where: { id: inventoryItemId },
        data: adding
          ? { currentStock: { increment: count } }
          : { currentStock: { decrement: count } },
        include: this.includeItemRelations,
      }),
      this.prisma.inventoryMovement.create({
        data: {
          restaurantId,
          inventoryItemId,
          quantityDelta,
          kind: InventoryMovementKind.MANUAL_ADJUST,
          description,
        },
      }),
    ]);

    return {
      item: updated,
      adjustment: {
        inventoryItemId,
        itemName: item.name,
        quantityDelta,
        reason: dto.reason.trim(),
        resultingStock: nextStock,
      },
    };
  }

  async getItemById(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id, restaurantId },
      include: this.includeItemRelations,
    });
    if (!item) {
      throw new NotFoundException('Inventory item not found.');
    }
    const history = await this.getStockHistoryForItem(actor, id);
    return { ...item, history };
  }

  async getItemHistory(actor: AuthUser, id: string) {
    await this.assertItemInRestaurant(actor, id);
    return this.getStockHistoryForItem(actor, id);
  }

  private async assertItemInRestaurant(actor: AuthUser, itemId: string) {
    const restaurantId = this.requireRestaurant(actor);
    const exists = await this.prisma.inventoryItem.findFirst({
      where: { id: itemId, restaurantId },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Inventory item not found.');
    }
  }

  private async getStockHistoryForItem(actor: AuthUser, itemId: string) {
    const restaurantId = this.requireRestaurant(actor);
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id: itemId, restaurantId },
      select: { currentStock: true },
    });

    if (!item) return [];

    const rows = await this.prisma.inventoryMovement.findMany({
      where: {
        inventoryItemId: itemId,
        restaurantId,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const currentStock = new Prisma.Decimal(item.currentStock.toString());
    const totalDelta = rows.reduce(
      (sum, row) => sum.add(new Prisma.Decimal(row.quantityDelta.toString())),
      new Prisma.Decimal(0),
    );

    let endingStock = currentStock.sub(totalDelta);

    return rows.map((row) => {
      const qty = new Prisma.Decimal(row.quantityDelta.toString());
      endingStock = endingStock.add(qty);
      return {
        dateTime: row.createdAt.toISOString(),
        description: row.description,
        kind: row.kind,
        quantityDelta: row.quantityDelta,
        endingStock: endingStock.toNumber(),
      };
    });
  }
}
