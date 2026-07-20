import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCashierNoteDto } from './dto/create-cashier-note.dto';
import { UpdateCashierNoteDto } from './dto/update-cashier-note.dto';

@Injectable()
export class CashierNotesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private async findOwnNote(actor: AuthUser, id: string) {
    const restaurantId = this.requireRestaurant(actor);
    const note = await this.prisma.cashierNote.findFirst({
      where: {
        id,
        restaurantId,
        createdByUserId: actor.sub,
      },
    });
    if (!note) {
      throw new NotFoundException('Note not found.');
    }
    return note;
  }

  create(actor: AuthUser, dto: CreateCashierNoteDto) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.cashierNote.create({
      data: {
        restaurantId,
        createdByUserId: actor.sub,
        title: dto.title?.trim() || null,
        content: dto.content.trim(),
      },
    });
  }

  list(actor: AuthUser) {
    const restaurantId = this.requireRestaurant(actor);
    return this.prisma.cashierNote.findMany({
      where: {
        restaurantId,
        createdByUserId: actor.sub,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  getOne(actor: AuthUser, id: string) {
    return this.findOwnNote(actor, id);
  }

  async update(actor: AuthUser, id: string, dto: UpdateCashierNoteDto) {
    await this.findOwnNote(actor, id);
    return this.prisma.cashierNote.update({
      where: { id },
      data: {
        ...(dto.title !== undefined
          ? { title: dto.title?.trim() || null }
          : {}),
        ...(dto.content !== undefined
          ? { content: dto.content.trim() }
          : {}),
      },
    });
  }

  async remove(actor: AuthUser, id: string) {
    await this.findOwnNote(actor, id);
    await this.prisma.cashierNote.delete({ where: { id } });
    return { success: true };
  }
}
