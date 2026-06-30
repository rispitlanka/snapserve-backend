import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const restaurantId = 'RUSICHCHATTI';
  const name = 'santhosh';

  console.log(`Finding user "${name}" in restaurant "${restaurantId}"...`);
  const user = await prisma.user.findUnique({
    where: {
      restaurantId_name: {
        restaurantId,
        name,
      },
    },
  });

  if (!user) {
    console.error(`User "${name}" not found in restaurant "${restaurantId}".`);
    process.exit(1);
  }

  console.log(`Found user: ${user.name} (ID: ${user.id})`);

  // 1. Find and close all active cashier register sessions for this user
  console.log('Finding active register sessions...');
  const activeSessions = await prisma.cashierRegisterSession.findMany({
    where: {
      cashierUserId: user.id,
      restaurantId,
      endedAt: null,
    },
  });

  console.log(`Found ${activeSessions.length} active sessions.`);
  if (activeSessions.length > 0) {
    const sessionIds = activeSessions.map((s) => s.id);
    
    // Free the registers
    const freedRegisters = await prisma.register.updateMany({
      where: {
        restaurantId,
        occupiedBySessionId: { in: sessionIds },
      },
      data: {
        occupiedBySessionId: null,
      },
    });
    console.log(`Freed ${freedRegisters.count} register(s).`);

    // End the sessions
    const endedSessions = await prisma.cashierRegisterSession.updateMany({
      where: {
        id: { in: sessionIds },
      },
      data: {
        endedAt: new Date(),
      },
    });
    console.log(`Ended ${endedSessions.count} session(s).`);
  }

  // 2. Find and close all open register accounts (shifts) opened by this user
  console.log('Finding open register accounts (shifts)...');
  const openAccounts = await prisma.registerAccount.findMany({
    where: {
      openedByUserId: user.id,
      restaurantId,
      closedAt: null,
    },
  });

  console.log(`Found ${openAccounts.length} open register account(s).`);
  if (openAccounts.length > 0) {
    const closedAccounts = await prisma.registerAccount.updateMany({
      where: {
        id: { in: openAccounts.map((acc) => acc.id) },
      },
      data: {
        closedAt: new Date(),
        closedByUserId: user.id,
        closingBalance: 0,
        cashOutAtClose: 0,
        closingBalanceOnHand: 0,
      },
    });
    console.log(`Closed ${closedAccounts.count} register account(s).`);
  }

  // 3. Revoke all active refresh sessions for the user to force relogin
  console.log('Revoking refresh sessions...');
  const revokedSessions = await prisma.refreshSession.updateMany({
    where: {
      userId: user.id,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
  console.log(`Revoked ${revokedSessions.count} refresh session(s).`);

  console.log('Successfully completed cleanup!');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
