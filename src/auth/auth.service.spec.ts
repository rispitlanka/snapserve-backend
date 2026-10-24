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

type RefreshSessionUpdateManyArgs = {
  where: {
    userId?: string;
    tokenHash?: string;
    revokedAt: null;
  };
  data: { revokedAt: Date };
};

type RefreshSessionCreateArgs = {
  data: {
    userId: string;
    registerId: string;
  };
};

type MockPrismaClient = {
  user: { findFirst: jest.Mock };
  register: { findFirst: jest.Mock };
  refreshSession: {
    create: typeof mockRefreshSessionCreate;
    updateMany: typeof mockRefreshSessionUpdateMany;
    findUnique: jest.Mock;
    count: jest.Mock;
  };
  cashierRegisterSession: {
    findMany: jest.Mock;
    updateMany: jest.Mock;
  };
  restaurant: { findUnique: jest.Mock };
  systemConfig: { findUnique: jest.Mock };
  $transaction: jest.Mock;
};

const mockRefreshSessionUpdateMany = jest.fn<
  Promise<{ count: number }>,
  [RefreshSessionUpdateManyArgs]
>();
const mockRefreshSessionCreate = jest.fn<
  Promise<{ id: string }>,
  [RefreshSessionCreateArgs]
>();

const mockPrisma: MockPrismaClient = {
  user: { findFirst: jest.fn() },
  register: { findFirst: jest.fn() },
  refreshSession: {
    create: mockRefreshSessionCreate,
    updateMany: mockRefreshSessionUpdateMany,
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

mockPrisma.$transaction.mockImplementation(
  (fn: (tx: MockPrismaClient) => unknown) => fn(mockPrisma),
);

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    mockPrisma.restaurant.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockPrisma.systemConfig.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockRefreshSessionUpdateMany.mockResolvedValue({ count: 1 });
    mockRefreshSessionCreate.mockResolvedValue({ id: 'sess-new' });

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
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: MockPrismaClient) => unknown) => fn(mockPrisma),
    );
    mockPrisma.restaurant.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockPrisma.systemConfig.findUnique.mockResolvedValue({
      kotTemplate: null,
      billTemplate: null,
    });
    mockRefreshSessionUpdateMany.mockResolvedValue({ count: 1 });
    mockRefreshSessionCreate.mockResolvedValue({ id: 'sess-new' });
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

    expect(mockRefreshSessionUpdateMany).toHaveBeenCalledTimes(1);
    const revokeSessionsCall = mockRefreshSessionUpdateMany.mock.calls[0]?.[0];
    expect(revokeSessionsCall?.where).toEqual({
      userId: 'waiter-1',
      revokedAt: null,
    });
    expect(revokeSessionsCall?.data.revokedAt).toBeInstanceOf(Date);

    expect(mockRefreshSessionCreate).toHaveBeenCalledTimes(1);
    const createSessionCall = mockRefreshSessionCreate.mock.calls[0]?.[0];
    expect(createSessionCall?.data.userId).toBe('waiter-1');
    expect(createSessionCall?.data.registerId).toBe('reg-2');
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
    expect(mockRefreshSessionUpdateMany).toHaveBeenCalledTimes(1);
    const logoutCall = mockRefreshSessionUpdateMany.mock.calls[0]?.[0];
    expect(typeof logoutCall?.where.tokenHash).toBe('string');
    expect(logoutCall?.where.revokedAt).toBeNull();
    expect(logoutCall?.data.revokedAt).toBeInstanceOf(Date);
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
