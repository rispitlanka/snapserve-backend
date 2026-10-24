import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { JwtStrategy } from './jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';

type RefreshSessionFindFirstArgs = {
  where: {
    userId: string;
    registerId: string;
    revokedAt: null;
  };
};

describe('JwtStrategy', () => {
  const mockRefreshSessionFindFirst = jest.fn<
    Promise<{ id: string } | null>,
    [RefreshSessionFindFirstArgs]
  >();

  const mockPrisma = {
    user: { findUnique: jest.fn() },
    register: { findUnique: jest.fn() },
    refreshSession: { findFirst: mockRefreshSessionFindFirst },
  };

  const configService = {
    get: jest.fn().mockReturnValue('test-secret'),
  } as unknown as ConfigService;

  let strategy: JwtStrategy;

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(
      configService,
      mockPrisma as unknown as PrismaService,
    );
  });

  it('rejects a waiter token whose register is no longer bound to an active session', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'waiter-1',
      role: Role.WAITER,
      isActive: true,
      restaurantId: 'rest-123',
      restaurant: { isActive: true },
    });
    mockPrisma.register.findUnique.mockResolvedValue({
      id: 'reg-old',
      restaurantId: 'rest-123',
      isActive: true,
      occupiedBySession: null,
    });
    mockRefreshSessionFindFirst.mockResolvedValue(null);

    await expect(
      strategy.validate({
        sub: 'waiter-1',
        role: Role.WAITER,
        restaurantId: 'rest-123',
        registerId: 'reg-old',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(mockRefreshSessionFindFirst).toHaveBeenCalledTimes(1);
    const findFirstCall = mockRefreshSessionFindFirst.mock.calls[0]?.[0];
    expect(findFirstCall?.where).toMatchObject({
      userId: 'waiter-1',
      registerId: 'reg-old',
      revokedAt: null,
    });
  });

  it('accepts a waiter token bound to the current register session', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'waiter-1',
      role: Role.WAITER,
      isActive: true,
      restaurantId: 'rest-123',
      restaurant: { isActive: true },
    });
    mockPrisma.register.findUnique.mockResolvedValue({
      id: 'reg-new',
      restaurantId: 'rest-123',
      isActive: true,
      occupiedBySession: null,
    });
    mockRefreshSessionFindFirst.mockResolvedValue({ id: 'sess-1' });

    await expect(
      strategy.validate({
        sub: 'waiter-1',
        role: Role.WAITER,
        restaurantId: 'rest-123',
        registerId: 'reg-new',
      }),
    ).resolves.toEqual({
      sub: 'waiter-1',
      role: Role.WAITER,
      restaurantId: 'rest-123',
      registerId: 'reg-new',
    });
  });
});
