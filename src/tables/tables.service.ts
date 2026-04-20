import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableDto } from './dto/update-table.dto';

@Injectable()
export class TablesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  async create(actor: AuthUser, dto: CreateTableDto) {
    const restaurantId = this.requireRestaurant(actor);
    try {
      return await this.prisma.diningTable.create({
        data: {
          restaurantId,
          name: dto.name.trim(),
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Table name already exists.');
      }
      throw error;
    }
  }

  list(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.diningTable.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(actor: AuthUser, id: string, dto: UpdateTableDto) {
    const restaurantId = this.requireRestaurant(actor);
    const exists = await this.prisma.diningTable.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Table not found.');
    }

    try {
      return await this.prisma.diningTable.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          isActive: dto.isActive,
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Table name already exists.');
      }
      throw error;
    }
  }
}
