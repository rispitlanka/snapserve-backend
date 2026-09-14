import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PettyCashEntryType as PrismaPettyCashEntryType,
  Prisma,
  Role,
} from '@prisma/client';
import type { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { SetOpeningBalanceDto } from './dto/set-opening-balance.dto';
import {
  CreatePettyCashEntryDto,
  PettyCashEntryType,
  PettyCashReimbursementSource,
} from './dto/create-entry.dto';
import { UpdatePettyCashEntryDto } from './dto/update-entry.dto';

type PettyCashEntryWithSession = Prisma.PettyCashEntryGetPayload<{
  include: {
    session: { select: { endedAt: true } };
  };
}>;

@Injectable()
export class PettyCashService {
  constructor(private readonly prisma: PrismaService) {}

  private requireRestaurant(actor: AuthUser): string {
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    return actor.restaurantId;
  }

  private async requireRegister(actor: AuthUser, registerId: string) {
    const restaurantId = this.requireRestaurant(actor);
    const reg = await this.prisma.register.findFirst({
      where: { id: registerId, restaurantId },
      select: { id: true, isActive: true },
    });
    if (!reg) {
      throw new NotFoundException('Register not found for this restaurant.');
    }
    if (!reg.isActive) {
      throw new BadRequestException('Register is not active.');
    }
    return { restaurantId, registerId };
  }

  private async getActiveSessionForCashier(
    restaurantId: string,
    registerId: string,
    cashierUserId: string,
  ) {
    return this.prisma.cashierRegisterSession.findFirst({
      where: {
        restaurantId,
        registerId,
        cashierUserId,
        endedAt: null,
      },
      select: { id: true },
    });
  }

  async setOpeningBalance(actor: AuthUser, dto: SetOpeningBalanceDto) {
    const { restaurantId, registerId } = await this.requireRegister(
      actor,
      dto.registerId,
    );

    const existing = await this.prisma.pettyCashOpening.findFirst({
      where: { restaurantId, registerId },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(
        'Opening balance is already set for this register and cannot be changed.',
      );
    }

    return this.prisma.pettyCashOpening.create({
      data: {
        restaurantId,
        registerId,
        amount: new Prisma.Decimal(dto.amount.toFixed(2)),
        createdById: actor.sub,
      },
    });
  }

  async getSummary(actor: AuthUser, registerId: string) {
    const { restaurantId } = await this.requireRegister(actor, registerId);

    const opening = await this.prisma.pettyCashOpening.findFirst({
      where: { restaurantId, registerId },
    });
    if (!opening) {
      return {
        hasOpeningBalance: false,
        openingBalance: new Prisma.Decimal(0),
        totalReimbursementAmount: new Prisma.Decimal(0),
        totalExpenseAmount: new Prisma.Decimal(0),
        runningBalance: new Prisma.Decimal(0),
      };
    }

    const entries = await this.prisma.pettyCashEntry.findMany({
      where: { restaurantId, registerId },
      select: { type: true, amount: true },
    });

    let balance = new Prisma.Decimal(opening.amount.toString());
    let totalReimbursementAmount = new Prisma.Decimal(0);
    let totalExpenseAmount = new Prisma.Decimal(0);
    for (const e of entries) {
      const amt = new Prisma.Decimal(e.amount.toString());
      if (e.type === PrismaPettyCashEntryType.EXPENSE) {
        balance = balance.sub(amt);
        totalExpenseAmount = totalExpenseAmount.add(amt);
      } else {
        balance = balance.add(amt);
        totalReimbursementAmount = totalReimbursementAmount.add(amt);
      }
    }

    return {
      hasOpeningBalance: true,
      openingBalance: opening.amount,
      totalReimbursementAmount,
      totalExpenseAmount,
      runningBalance: balance,
    };
  }

  async createEntry(actor: AuthUser, dto: CreatePettyCashEntryDto) {
    const { restaurantId, registerId } = await this.requireRegister(
      actor,
      dto.registerId,
    );

    // Make sure opening is set once before any entries
    const opening = await this.prisma.pettyCashOpening.findFirst({
      where: { restaurantId, registerId },
      select: { id: true },
    });
    if (!opening) {
      throw new BadRequestException(
        'Opening balance is not set for this register. Set it before adding entries.',
      );
    }

    let sessionId: string | null = null;
    if (actor.role === Role.CASHIER) {
      const session = await this.getActiveSessionForCashier(
        restaurantId,
        registerId,
        actor.sub,
      );
      if (!session) {
        throw new ForbiddenException(
          'No active register session found for this cashier and register.',
        );
      }
      sessionId = session.id;
    }

    if (dto.type === PettyCashEntryType.REIMBURSEMENT) {
      if (!dto.reimbursementSource) {
        throw new BadRequestException(
          'reimbursementSource is required when type is REIMBURSEMENT.',
        );
      }
      if (
        dto.reimbursementSource === PettyCashReimbursementSource.REGISTER &&
        !dto.reimbursementRegisterId
      ) {
        throw new BadRequestException(
          'reimbursementRegisterId is required when reimbursementSource is REGISTER.',
        );
      }
    }

    return this.prisma.pettyCashEntry.create({
      data: {
        restaurantId,
        registerId,
        sessionId,
        type: dto.type,
        date: new Date(dto.date),
        amount: new Prisma.Decimal(dto.amount.toFixed(2)),
        receiptNumber: dto.receiptNumber,
        payeeName: dto.payeeName,
        description: dto.description,
        reimbursementSource: dto.reimbursementSource ?? null,
        reimbursementRegisterId: dto.reimbursementRegisterId ?? null,
        createdById: actor.sub,
      },
    });
  }

  async listEntries(
    actor: AuthUser,
    registerId: string,
    sessionScope: 'current' | 'all' = 'current',
  ) {
    const { restaurantId } = await this.requireRegister(actor, registerId);

    let sessionId: string | undefined;
    if (sessionScope === 'current') {
      if (actor.role !== Role.CASHIER) {
        throw new ForbiddenException(
          'Only cashiers can list petty cash entries for the current session.',
        );
      }
      const session = await this.getActiveSessionForCashier(
        restaurantId,
        registerId,
        actor.sub,
      );
      if (!session) {
        throw new ForbiddenException(
          'No active register session found for this cashier and register.',
        );
      }
      sessionId = session.id;
    }

    const openAccount = await this.prisma.registerAccount.findFirst({
      where: { registerId, restaurantId, closedAt: null },
      select: { id: true },
    });

    const entries = await this.prisma.pettyCashEntry.findMany({
      where: {
        restaurantId,
        registerId,
        ...(sessionScope === 'current' ? { sessionId } : {}),
      },
      include: {
        session: { select: { endedAt: true } },
      },
      orderBy: { date: 'asc' },
    });

    const mappedEntries = entries.map((e: PettyCashEntryWithSession) => {
      const { session, ...rest } = e;
      const entryIsRegisterClosed = session ? session.endedAt !== null : false;
      return {
        ...rest,
        isRegisterClosed: entryIsRegisterClosed,
      };
    });

    return {
      isRegisterClosed: !openAccount,
      entries: mappedEntries,
    };
  }

  async updateEntry(
    actor: AuthUser,
    entryId: string,
    dto: UpdatePettyCashEntryDto,
  ) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.pettyCashEntry.findFirst({
      where: { id: entryId, restaurantId },
      select: {
        id: true,
        registerId: true,
        sessionId: true,
        createdById: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Petty cash entry not found.');
    }

    // Optionally, enforce that only the same cashier in the same session can edit
    if (actor.role === Role.CASHIER && existing.createdById !== actor.sub) {
      throw new ForbiddenException(
        'You cannot edit entries created by another user.',
      );
    }

    const data: Prisma.PettyCashEntryUpdateInput = {};
    if (dto.date !== undefined) {
      data.date = new Date(dto.date);
    }
    if (dto.amount !== undefined) {
      data.amount = new Prisma.Decimal(dto.amount.toFixed(2));
    }
    if (dto.receiptNumber !== undefined) {
      data.receiptNumber = dto.receiptNumber;
    }
    if (dto.payeeName !== undefined) {
      data.payeeName = dto.payeeName;
    }
    if (dto.description !== undefined) {
      data.description = dto.description;
    }
    if (dto.type !== undefined) {
      data.type = dto.type;
    }
    if (dto.reimbursementSource !== undefined) {
      data.reimbursementSource = dto.reimbursementSource;
    }
    if (dto.reimbursementRegisterId !== undefined) {
      data.reimbursementRegisterId = dto.reimbursementRegisterId;
    }

    return this.prisma.pettyCashEntry.update({
      where: { id: entryId },
      data,
    });
  }

  async deleteEntry(actor: AuthUser, entryId: string) {
    const restaurantId = this.requireRestaurant(actor);
    const existing = await this.prisma.pettyCashEntry.findFirst({
      where: { id: entryId, restaurantId },
      select: { id: true, createdById: true },
    });
    if (!existing) {
      throw new NotFoundException('Petty cash entry not found.');
    }

    if (actor.role === Role.CASHIER && existing.createdById !== actor.sub) {
      throw new ForbiddenException(
        'You cannot delete entries created by another user.',
      );
    }

    await this.prisma.pettyCashEntry.delete({
      where: { id: entryId },
    });
    return { success: true };
  }
}
