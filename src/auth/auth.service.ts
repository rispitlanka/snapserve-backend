import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { AuthUser } from '../common/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  private readonly refreshTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    configService: ConfigService,
  ) {
    this.refreshTtlSeconds = Number(
      configService.get<string>('JWT_EXPIRES_IN') ?? '604800',
    );
  }

  async login(dto: LoginDto) {
    const restaurantId = dto.restaurantId?.trim() || undefined;
    const name = dto.name?.trim() || undefined;
    const isSuperAdminLogin = !restaurantId && !name;
    const isRestaurantLogin = !!restaurantId && !!name;

    if (!isSuperAdminLogin && !isRestaurantLogin) {
      throw new BadRequestException(
        'Provide either password-only (super admin) or restaurantId+name+password.',
      );
    }

    const user = isSuperAdminLogin
      ? await this.prisma.user.findFirst({
          where: { role: Role.SUPER_ADMIN },
          include: { restaurant: true },
        })
      : await this.prisma.user.findFirst({
          where: {
            restaurantId: { equals: restaurantId, mode: 'insensitive' },
            name: { equals: name, mode: 'insensitive' },
          },
          include: { restaurant: true },
        });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    if (!user.isActive) {
      throw new ForbiddenException('User account is inactive.');
    }

    if (user.role !== Role.SUPER_ADMIN && !user.restaurant?.isActive) {
      throw new ForbiddenException('Restaurant is inactive.');
    }

    const passwordOk = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordOk) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    const tokens = await this.issueTokens(
      user.id,
      user.role,
      user.restaurantId,
    );
    return {
      ...tokens,
      requiresRegisterSelection: this.needsRegisterSelection(user.role),
      registerId: null,
    };
  }

  async refresh(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);
    const now = new Date();

    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      include: { user: { include: { restaurant: true } } },
    });

    if (!session || session.revokedAt || session.expiresAt <= now) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    if (!session.user.isActive) {
      throw new ForbiddenException('User account is inactive.');
    }

    if (
      session.user.role !== Role.SUPER_ADMIN &&
      !session.user.restaurant?.isActive
    ) {
      throw new ForbiddenException('Restaurant is inactive.');
    }

    return this.prisma.$transaction(async (tx) => {
      const tokenBundle = this.buildTokenBundle(
        session.user.id,
        session.user.role,
        session.user.restaurantId,
        session.registerId,
      );

      const newSession = await tx.refreshSession.create({
        data: {
          userId: session.user.id,
          tokenHash: this.hashToken(tokenBundle.refreshToken),
          expiresAt: tokenBundle.refreshExpiresAt,
          registerId: session.registerId,
        },
      });

      await tx.refreshSession.update({
        where: { id: session.id },
        data: {
          revokedAt: now,
          replacedBySessionId: newSession.id,
        },
      });

      return {
        accessToken: tokenBundle.accessToken,
        refreshToken: tokenBundle.refreshToken,
        requiresRegisterSelection:
          this.needsRegisterSelection(session.user.role) && !session.registerId,
        registerId: session.registerId,
      };
    });
  }

  async logout(refreshToken: string): Promise<{ success: true }> {
    const tokenHash = this.hashToken(refreshToken);
    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (
      session?.user.role === Role.CASHIER &&
      session.user.restaurantId &&
      session.registerId
    ) {
      const otherActiveSessions = await this.prisma.refreshSession.count({
        where: {
          userId: session.user.id,
          registerId: session.registerId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          NOT: { tokenHash },
        },
      });
      // Keep the till occupied when the same cashier is still signed in elsewhere.
      if (otherActiveSessions === 0) {
        await this.releaseCashierRegister(
          session.user.id,
          session.user.restaurantId,
          session.registerId,
        );
      }
    }
    await this.prisma.refreshSession.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  async selectRegister(actor: AuthUser, registerId: string) {
    if (!this.needsRegisterSelection(actor.role)) {
      throw new ForbiddenException(
        'Only cashiers and waiters can select a register.',
      );
    }
    if (!actor.restaurantId) {
      throw new ForbiddenException('Restaurant context is required.');
    }
    const restaurantId = actor.restaurantId;

    if (actor.role === Role.WAITER) {
      return this.selectWaiterRegister(actor, restaurantId, registerId);
    }

    const txResult = await this.prisma.$transaction(
      async (tx) => {
        // Interactive tx param is typed with Omit<>; cast restores full client surface for TS/IDE.
        const db = tx as unknown as PrismaClient;
        const register = await db.register.findFirst({
          where: { id: registerId, restaurantId, isActive: true },
          select: {
            id: true,
            occupiedBySessionId: true,
            occupiedBySession: {
              select: {
                cashierUserId: true,
              },
            },
          },
        });
        if (!register) {
          throw new BadRequestException('Register is not available.');
        }
        if (
          register.occupiedBySessionId &&
          register.occupiedBySession?.cashierUserId !== actor.sub
        ) {
          throw new ConflictException(
            'Register is already occupied by another cashier. Please log out from the other device first.',
          );
        }

        await this.releaseCashierRegister(
          actor.sub,
          restaurantId,
          undefined,
          db,
        );

        const openAccount = await db.registerAccount.findFirst({
          where: { registerId, restaurantId, closedAt: null },
          select: { id: true, openedByUserId: true },
        });
        if (openAccount && openAccount.openedByUserId !== actor.sub) {
          throw new ConflictException(
            'Register is occupied. Only the cashier who opened it can resume or close it.',
          );
        }

        const activeSession = await db.cashierRegisterSession.create({
          data: {
            restaurantId,
            registerId,
            cashierUserId: actor.sub,
          },
        });

        const acquired = await db.register.updateMany({
          where: {
            id: registerId,
            restaurantId,
            occupiedBySessionId: null,
          },
          data: { occupiedBySessionId: activeSession.id },
        });
        if (acquired.count !== 1) {
          throw new ConflictException('Register is already occupied.');
        }

        if (!openAccount) {
          const lastClosedAccount = await db.registerAccount.findFirst({
            where: { registerId, restaurantId, closedAt: { not: null } },
            orderBy: { closedAt: 'desc' },
            select: { closingBalanceOnHand: true },
          });

          const newAccount = await db.registerAccount.create({
            data: {
              restaurantId,
              registerId,
              openedByUserId: actor.sub,
              openingBalance: lastClosedAccount?.closingBalanceOnHand ?? 0,
            },
          });

          await db.expense.updateMany({
            where: {
              registerId,
              registerAccountId: null,
              paymentMethod: 'CASH',
            },
            data: { registerAccountId: newAccount.id },
          });

          await db.purchasePayment.updateMany({
            where: {
              registerId,
              registerAccountId: null,
              method: 'CASH',
            },
            data: { registerAccountId: newAccount.id },
          });
        }

        const tokens = this.buildTokenBundle(
          actor.sub,
          actor.role,
          restaurantId,
          registerId,
        );
        await db.refreshSession.create({
          data: {
            userId: actor.sub,
            tokenHash: this.hashToken(tokens.refreshToken),
            expiresAt: tokens.refreshExpiresAt,
            registerId,
          },
        });

        return {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          requiresRegisterSelection: false,
          registerId,
        };
      },
      { timeout: 15000 },
    );

    return {
      ...txResult,
      printTemplates: await this.loadPrintTemplates(restaurantId),
    };
  }

  private async selectWaiterRegister(
    actor: AuthUser,
    restaurantId: string,
    registerId: string,
  ) {
    const tokens = this.buildTokenBundle(
      actor.sub,
      actor.role,
      restaurantId,
      registerId,
    );

    await this.prisma.$transaction(async (tx) => {
      const register = await tx.register.findFirst({
        where: { id: registerId, restaurantId, isActive: true },
        select: { id: true },
      });
      if (!register) {
        throw new BadRequestException('Register is not available.');
      }

      await tx.refreshSession.updateMany({
        where: { userId: actor.sub, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await tx.refreshSession.create({
        data: {
          userId: actor.sub,
          tokenHash: this.hashToken(tokens.refreshToken),
          expiresAt: tokens.refreshExpiresAt,
          registerId,
        },
      });
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      requiresRegisterSelection: false,
      registerId,
      printTemplates: await this.loadPrintTemplates(restaurantId),
    };
  }

  async changePassword(user: AuthUser, dto: ChangePasswordDto) {
    const dbUser = await this.prisma.user.findUnique({
      where: { id: user.sub },
    });

    if (!dbUser) {
      throw new UnauthorizedException('User not found.');
    }

    const valid = await bcrypt.compare(
      dto.currentPassword,
      dbUser.passwordHash,
    );
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect.');
    }

    const newPasswordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      const db = tx as unknown as PrismaClient;
      await db.user.update({
        where: { id: user.sub },
        data: { passwordHash: newPasswordHash },
      });

      await db.refreshSession.updateMany({
        where: { userId: user.sub, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    return { success: true };
  }

  private needsRegisterSelection(role: Role): boolean {
    return role === Role.CASHIER || role === Role.WAITER;
  }

  private async loadPrintTemplates(restaurantId: string) {
    const [restaurantTemplates, globalTemplates] = await Promise.all([
      this.prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: { kotTemplate: true, billTemplate: true },
      }),
      this.prisma.systemConfig.findUnique({
        where: { id: 'global' },
        select: { kotTemplate: true, billTemplate: true },
      }),
    ]);

    return {
      BILL:
        restaurantTemplates?.billTemplate ??
        globalTemplates?.billTemplate ??
        null,
      KOT:
        restaurantTemplates?.kotTemplate ??
        globalTemplates?.kotTemplate ??
        null,
    };
  }

  private async issueTokens(
    userId: string,
    role: Role,
    restaurantId: string | null,
  ) {
    const tokenBundle = this.buildTokenBundle(userId, role, restaurantId, null);
    await this.prisma.refreshSession.create({
      data: {
        userId,
        tokenHash: this.hashToken(tokenBundle.refreshToken),
        expiresAt: tokenBundle.refreshExpiresAt,
      },
    });

    return {
      accessToken: tokenBundle.accessToken,
      refreshToken: tokenBundle.refreshToken,
    };
  }

  private buildTokenBundle(
    userId: string,
    role: Role,
    restaurantId: string | null,
    registerId: string | null,
  ) {
    const payload = { sub: userId, role, restaurantId, registerId };
    const accessToken = this.jwtService.sign(payload);
    const refreshToken = randomBytes(48).toString('hex');
    const refreshExpiresAt = new Date(
      Date.now() + this.refreshTtlSeconds * 1000,
    );

    return { accessToken, refreshToken, refreshExpiresAt };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async releaseCashierRegister(
    userId: string,
    restaurantId: string,
    registerId?: string,
    db: PrismaClient = this.prisma as unknown as PrismaClient,
  ) {
    const activeSessions = await db.cashierRegisterSession.findMany({
      where: {
        cashierUserId: userId,
        restaurantId,
        endedAt: null,
        ...(registerId ? { registerId } : {}),
      },
      select: { id: true },
    });
    if (activeSessions.length === 0) {
      return;
    }

    const ids = activeSessions.map((s) => s.id);
    await db.register.updateMany({
      where: { restaurantId, occupiedBySessionId: { in: ids } },
      data: { occupiedBySessionId: null },
    });
    await db.cashierRegisterSession.updateMany({
      where: { id: { in: ids }, endedAt: null },
      data: { endedAt: new Date() },
    });
  }
}
