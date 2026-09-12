import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
}));

describe('AuthService', () => {
  let service: AuthService;

  const mockPrisma = {
    user: { findFirst: jest.fn() },
    register: { findFirst: jest.fn() },
    refreshSession: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    cashierRegisterSession: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    restaurant: { findUnique: jest.fn() },
    systemConfig: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    mockPrisma.$transaction.mockImplementation(async (fn: (tx: typeof mockPrisma) => unknown) =>
      fn(mockPrisma),
    );
    mockPrisma.restaurant.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockPrisma.systemConfig.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockPrisma.refreshSession.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.refreshSession.create.mockResolvedValue({ id: 'sess-new' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: JwtService,
          useValue: { sign: jest.fn().mockReturnValue('access-token') },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('604800') },
        },
      ],
    }).compile();

    service = module.get(AuthService);
    jest.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (fn: (tx: typeof mockPrisma) => unknown) =>
      fn(mockPrisma),
    );
    mockPrisma.restaurant.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockPrisma.systemConfig.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockPrisma.refreshSession.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.refreshSession.create.mockResolvedValue({ id: 'sess-new' });
  });

  it('revokes prior waiter sessions when selecting a new register', async () => {
    mockPrisma.register.findFirst.mockResolvedValue({ id: 'reg-2' });

    const result = await service.selectRegister(
      {
        sub: 'waiter-1',
        role: Role.WAITER,
        restaurantId: 'rest-123',
        registerId: 'reg-1',
      },
      'reg-2',
    );

    expect(mockPrisma.refreshSession.updateMany).toHaveBeenCalledWith({
      where: { userId: 'waiter-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(mockPrisma.refreshSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'waiter-1',
          registerId: 'reg-2',
        }),
      }),
    );
    expect(result.registerId).toBe('reg-2');
    expect(result.requiresRegisterSelection).toBe(false);
  });

  it('does not release the register when another cashier browser is still signed in', async () => {
    mockPrisma.refreshSession.findUnique.mockResolvedValue({
      id: 'sess-browser-1',
      tokenHash: 'hash-1',
      registerId: 'reg-1',
      user: {
        id: 'cashier-1',
        role: Role.CASHIER,
        restaurantId: 'rest-123',
      },
    });
    mockPrisma.refreshSession.count.mockResolvedValue(2);

    await service.logout('refresh-token-browser-1');

    expect(mockPrisma.refreshSession.count).toHaveBeenCalled();
    expect(mockPrisma.cashierRegisterSession.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.refreshSession.updateMany).toHaveBeenCalledWith({
      where: { tokenHash: expect.any(String), revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('matches restaurant id and user name case-insensitively on login', async () => {
    mockPrisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      role: Role.CASHIER,
      isActive: true,
      restaurantId: 'RUSICHCHATTI',
      passwordHash: 'hashed',
      restaurant: { isActive: true },
    });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    await service.login({
      restaurantId: 'rusichchatti',
      name: 'sangeerthana',
      password: 'Owner@12345',
    });

    expect(mockPrisma.user.findFirst).toHaveBeenCalledWith({
      where: {
        restaurantId: { equals: 'rusichchatti', mode: 'insensitive' },
        name: { equals: 'sangeerthana', mode: 'insensitive' },
      },
      include: { restaurant: true },
    });
  });
});
