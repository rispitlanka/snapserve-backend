import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AssetTransactionType, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAssetCategoryDto } from './dto/create-asset-category.dto';
import { CreateAssetLocationDto } from './dto/create-asset-location.dto';
import { CreateAssetItemDto } from './dto/create-asset-item.dto';
import { UpdateAssetItemDto } from './dto/update-asset-item.dto';
import { CreateAssetTransactionDto } from './dto/create-asset-transaction.dto';
import { UpdateAssetTransactionDto } from './dto/update-asset-transaction.dto';

@Injectable()
export class AssetManagementService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  // ── Categories ────────────────────────────────────────────────────────────

  async createCategory(actor: AuthUser, dto: CreateAssetCategoryDto) {
    const restaurantId = this.requireRestaurant(actor);
    try {
      return await this.prisma.assetCategory.create({
        data: { restaurantId, name: dto.name.trim() },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('Category name already exists.');
      }
      throw err;
    }
  }

  listCategories(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.assetCategory.findMany({
      where: { restaurantId },
      orderBy: { name: 'asc' },
    });
  }

  async deleteCategory(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const exists = await this.prisma.assetCategory.findFirst({
      where: { id, restaurantId },
    });
    if (!exists) throw new NotFoundException('Category not found.');
    try {
      await this.prisma.assetCategory.delete({ where: { id } });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2003'
      ) {
        throw new BadRequestException(
          'Category is in use by one or more items.',
        );
      }
      throw err;
    }
    return { success: true };
  }

  // ── Locations ─────────────────────────────────────────────────────────────

  async createLocation(actor: AuthUser, dto: CreateAssetLocationDto) {
    const restaurantId = this.requireRestaurant(actor);
    try {
      return await this.prisma.assetLocation.create({
        data: { restaurantId, name: dto.name.trim() },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('Location name already exists.');
      }
      throw err;
    }
  }

  listLocations(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.assetLocation.findMany({
      where: { restaurantId },
      orderBy: { name: 'asc' },
    });
  }

  async deleteLocation(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const exists = await this.prisma.assetLocation.findFirst({
      where: { id, restaurantId },
    });
    if (!exists) throw new NotFoundException('Location not found.');
    try {
      await this.prisma.assetLocation.delete({ where: { id } });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2003'
      ) {
        throw new BadRequestException(
          'Location is in use by one or more items.',
        );
      }
      throw err;
    }
    return { success: true };
  }

  // ── Items ─────────────────────────────────────────────────────────────────

  async createItem(actor: AuthUser, dto: CreateAssetItemDto) {
    const restaurantId = this.requireRestaurant(actor);

    const [category, location] = await Promise.all([
      this.prisma.assetCategory.findFirst({
        where: { id: dto.categoryId, restaurantId },
      }),
      this.prisma.assetLocation.findFirst({
        where: { id: dto.locationId, restaurantId },
      }),
    ]);
    if (!category) throw new BadRequestException('Category not found.');
    if (!location) throw new BadRequestException('Location not found.');

    try {
      return await this.prisma.assetItem.create({
        data: {
          ...(dto.id ? { id: dto.id } : {}),
          restaurantId,
          sku: dto.sku,
          name: dto.name.trim(),
          categoryId: dto.categoryId,
          locationId: dto.locationId,
          currentQuantity: dto.currentQuantity ?? 0,
        },
        include: { category: true, location: true },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const target = (err.meta?.target as string[] | undefined) ?? [];
        if (target.includes('sku')) {
          throw new ConflictException(
            'An asset item with this SKU already exists.',
          );
        }
        if (target.includes('name')) {
          throw new ConflictException(
            'An asset item with this name already exists.',
          );
        }
        throw new ConflictException(
          'An item with this ID or name already exists.',
        );
      }
      throw err;
    }
  }

  listItems(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.assetItem.findMany({
      where: { restaurantId },
      include: { category: true, location: true },
      orderBy: { name: 'asc' },
    });
  }

  async getItem(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const item = await this.prisma.assetItem.findFirst({
      where: { id, restaurantId },
      include: {
        category: true,
        location: true,
        transactions: { orderBy: { date: 'desc' } },
      },
    });
    if (!item) throw new NotFoundException('Asset item not found.');
    return item;
  }

  async updateItem(actor: AuthUser, id: string, dto: UpdateAssetItemDto) {
    const restaurantId = this.requireRestaurant(actor);
    const exists = await this.prisma.assetItem.findFirst({
      where: { id, restaurantId },
    });
    if (!exists) throw new NotFoundException('Asset item not found.');

    if (dto.categoryId) {
      const cat = await this.prisma.assetCategory.findFirst({
        where: { id: dto.categoryId, restaurantId },
      });
      if (!cat) throw new BadRequestException('Category not found.');
    }
    if (dto.locationId) {
      const loc = await this.prisma.assetLocation.findFirst({
        where: { id: dto.locationId, restaurantId },
      });
      if (!loc) throw new BadRequestException('Location not found.');
    }

    try {
      return await this.prisma.assetItem.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          categoryId: dto.categoryId,
          locationId: dto.locationId,
        },
        include: { category: true, location: true },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('Item name already exists.');
      }
      throw err;
    }
  }

  async deleteItem(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const exists = await this.prisma.assetItem.findFirst({
      where: { id, restaurantId },
    });
    if (!exists) throw new NotFoundException('Asset item not found.');
    await this.prisma.assetItem.delete({ where: { id } });
    return { success: true };
  }

  // ── Transactions ──────────────────────────────────────────────────────────

  async createTransaction(
    actor: AuthUser,
    itemId: string,
    dto: CreateAssetTransactionDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const item = await this.prisma.assetItem.findFirst({
      where: { id: itemId, restaurantId },
      select: { id: true, currentQuantity: true },
    });
    if (!item) throw new NotFoundException('Asset item not found.');

    if (dto.type === AssetTransactionType.DEDUCT) {
      const projected = item.currentQuantity - dto.quantityChanged;
      if (projected < 0) {
        throw new BadRequestException(
          `Insufficient quantity. Current: ${item.currentQuantity}, requested deduction: ${dto.quantityChanged}.`,
        );
      }
    }

    const [transaction] = await this.prisma.$transaction([
      this.prisma.assetTransaction.create({
        data: {
          restaurantId,
          assetItemId: itemId,
          type: dto.type,
          quantityChanged: dto.quantityChanged,
          reason: dto.reason,
          date: new Date(dto.date),
          handledBy: dto.handledBy.trim(),
          notes: dto.notes?.trim(),
        },
      }),
      this.prisma.assetItem.update({
        where: { id: itemId },
        data: {
          currentQuantity:
            dto.type === AssetTransactionType.ADD
              ? { increment: dto.quantityChanged }
              : { decrement: dto.quantityChanged },
        },
      }),
    ]);
    return transaction;
  }

  listTransactions(actor: AuthUser, itemId: string) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.assetTransaction.findMany({
      where: { assetItemId: itemId, restaurantId },
      orderBy: { date: 'desc' },
    });
  }

  async updateTransaction(
    actor: AuthUser,
    transactionId: string,
    dto: UpdateAssetTransactionDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const txn = await this.prisma.assetTransaction.findFirst({
      where: { id: transactionId, restaurantId },
    });
    if (!txn) throw new NotFoundException('Transaction not found.');

    const item = await this.prisma.assetItem.findFirst({
      where: { id: txn.assetItemId, restaurantId },
      select: { id: true, currentQuantity: true },
    });
    if (!item) throw new NotFoundException('Asset item not found.');

    // Reverse old effect, apply new effect, check result won't go negative.
    const oldDelta =
      txn.type === AssetTransactionType.ADD
        ? txn.quantityChanged
        : -txn.quantityChanged;
    const newType = dto.type ?? txn.type;
    const newQty = dto.quantityChanged ?? txn.quantityChanged;
    const newDelta = newType === AssetTransactionType.ADD ? newQty : -newQty;
    const netChange = newDelta - oldDelta;
    const projected = item.currentQuantity + netChange;

    if (projected < 0) {
      throw new BadRequestException(
        `Update would result in negative quantity (${projected}). Current: ${item.currentQuantity}.`,
      );
    }

    const ops: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.assetTransaction.update({
        where: { id: transactionId },
        data: {
          type: dto.type,
          quantityChanged: dto.quantityChanged,
          reason: dto.reason,
          date: dto.date ? new Date(dto.date) : undefined,
          handledBy: dto.handledBy?.trim(),
          notes: dto.notes?.trim(),
        },
      }),
    ];
    if (netChange !== 0) {
      ops.push(
        this.prisma.assetItem.update({
          where: { id: item.id },
          data: { currentQuantity: { increment: netChange } },
        }),
      );
    }

    const results = await this.prisma.$transaction(ops);
    return results[0];
  }

  async deleteTransaction(actor: AuthUser, transactionId: string) {
    const restaurantId = this.requireRestaurant(actor);
    const txn = await this.prisma.assetTransaction.findFirst({
      where: { id: transactionId, restaurantId },
    });
    if (!txn) throw new NotFoundException('Transaction not found.');

    const item = await this.prisma.assetItem.findFirst({
      where: { id: txn.assetItemId, restaurantId },
      select: { id: true, currentQuantity: true },
    });
    if (!item) throw new NotFoundException('Asset item not found.');

    // Reverse the transaction's effect on stock.
    const reversal =
      txn.type === AssetTransactionType.ADD
        ? -txn.quantityChanged
        : txn.quantityChanged;
    const projected = item.currentQuantity + reversal;
    if (projected < 0) {
      throw new BadRequestException(
        `Deleting this transaction would result in negative quantity (${projected}). Adjust other transactions first.`,
      );
    }

    await this.prisma.$transaction([
      this.prisma.assetTransaction.delete({ where: { id: transactionId } }),
      this.prisma.assetItem.update({
        where: { id: item.id },
        data: { currentQuantity: { increment: reversal } },
      }),
    ]);
    return { success: true };
  }
}
