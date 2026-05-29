-- CreateTable
CREATE TABLE "SystemConfig" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "kotTemplate" TEXT,
    "billTemplate" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemConfig_pkey" PRIMARY KEY ("id")
);

-- Seed the singleton row so it always exists
INSERT INTO "SystemConfig" ("id", "updatedAt") VALUES ('global', NOW());
