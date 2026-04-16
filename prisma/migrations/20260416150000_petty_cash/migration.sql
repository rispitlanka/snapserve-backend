-- CreateEnum
CREATE TYPE "PettyCashEntryType" AS ENUM ('EXPENSE', 'REIMBURSEMENT');

-- CreateEnum
CREATE TYPE "PettyCashReimbursementSource" AS ENUM ('BANK', 'REGISTER');

-- CreateTable for opening balance (one per register)
CREATE TABLE "PettyCashOpening" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "registerId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PettyCashOpening_pkey" PRIMARY KEY ("id")
);

-- CreateTable for entries
CREATE TABLE "PettyCashEntry" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "registerId" TEXT NOT NULL,
    "sessionId" TEXT,
    "type" "PettyCashEntryType" NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "receiptNumber" TEXT,
    "payeeName" TEXT,
    "description" TEXT,
    "reimbursementSource" "PettyCashReimbursementSource",
    "reimbursementRegisterId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PettyCashEntry_pkey" PRIMARY KEY ("id")
);

-- Constraints
ALTER TABLE "PettyCashOpening" ADD CONSTRAINT "PettyCashOpening_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PettyCashOpening" ADD CONSTRAINT "PettyCashOpening_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PettyCashOpening" ADD CONSTRAINT "PettyCashOpening_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "PettyCashOpening_registerId_key" ON "PettyCashOpening"("registerId");

ALTER TABLE "PettyCashEntry" ADD CONSTRAINT "PettyCashEntry_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PettyCashEntry" ADD CONSTRAINT "PettyCashEntry_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PettyCashEntry" ADD CONSTRAINT "PettyCashEntry_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "CashierRegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PettyCashEntry" ADD CONSTRAINT "PettyCashEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "PettyCashEntry_restaurantId_registerId_date_idx" ON "PettyCashEntry"("restaurantId","registerId","date");
CREATE INDEX "PettyCashEntry_restaurantId_registerId_sessionId_idx" ON "PettyCashEntry"("restaurantId","registerId","sessionId");

