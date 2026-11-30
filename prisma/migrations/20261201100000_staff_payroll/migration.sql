-- Staff, attendance & payroll (Phase 1 of the Staff & Payroll plan).
-- Additive only: new enums, seven new tables, and one new column on "Expense"
-- ("source", default MANUAL, so every existing expense becomes MANUAL).
-- No existing table, column or row is dropped, renamed or rewritten.

-- CreateEnum
CREATE TYPE "ExpenseSource" AS ENUM ('MANUAL', 'PAYROLL');

-- CreateEnum
CREATE TYPE "PayType" AS ENUM ('MONTHLY', 'DAILY', 'HOURLY');

-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('PERMANENT', 'CONTRACT', 'CASUAL');

-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'RESIGNED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'HALF_DAY', 'PAID_LEAVE', 'UNPAID_LEAVE', 'DAY_OFF', 'HOLIDAY');

-- CreateEnum
CREATE TYPE "AdvanceSource" AS ENUM ('REGISTER_CASH', 'BANK', 'OTHER');

-- CreateEnum
CREATE TYPE "AdvanceRecoveryMode" AS ENUM ('FULL_NEXT_PAYROLL', 'MONTHLY_INSTALLMENT');

-- CreateEnum
CREATE TYPE "AdjustmentKind" AS ENUM ('ADDITION', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'FINALIZED', 'PAID');

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "source" "ExpenseSource" NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "Employee" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "employeeCode" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "nic" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "photoUrl" TEXT,
    "designation" TEXT NOT NULL,
    "employmentType" "EmploymentType" NOT NULL DEFAULT 'PERMANENT',
    "joinDate" DATE NOT NULL,
    "leaveDate" DATE,
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "payType" "PayType" NOT NULL,
    "basicRate" DECIMAL(12,2) NOT NULL,
    "epfEnabled" BOOLEAN NOT NULL DEFAULT false,
    "epfNumber" TEXT,
    "bankName" TEXT,
    "bankAccountNo" TEXT,
    "emergencyName" TEXT,
    "emergencyPhone" TEXT,
    "notes" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRecord" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "checkIn" TIMESTAMP(3),
    "checkOut" TIMESTAMP(3),
    "otHours" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "payrollRunId" TEXT,
    "markedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeAdvance" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT,
    "source" "AdvanceSource" NOT NULL,
    "registerId" TEXT,
    "expenseId" TEXT,
    "recoveryMode" "AdvanceRecoveryMode" NOT NULL DEFAULT 'FULL_NEXT_PAYROLL',
    "installmentAmount" DECIMAL(12,2),
    "recoveredAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "isSettled" BOOLEAN NOT NULL DEFAULT false,
    "idempotencyKey" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeAdvance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollAdjustment" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "periodMonth" TEXT NOT NULL,
    "kind" "AdjustmentKind" NOT NULL,
    "label" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "epfLiable" BOOLEAN NOT NULL DEFAULT false,
    "payrollRunId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "periodMonth" TEXT NOT NULL,
    "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
    "totalGross" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalNet" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalEmployerEpf" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalEtf" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "finalizedAt" TIMESTAMP(3),
    "finalizedById" TEXT,
    "epfEtfPaidAt" TIMESTAMP(3),
    "epfEtfExpenseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payslip" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "periodMonth" TEXT NOT NULL,
    "payType" "PayType" NOT NULL,
    "basicRate" DECIMAL(12,2) NOT NULL,
    "daysPresent" DECIMAL(5,2) NOT NULL,
    "daysAbsent" DECIMAL(5,2) NOT NULL,
    "otHours" DECIMAL(6,2) NOT NULL,
    "basicEarned" DECIMAL(12,2) NOT NULL,
    "noPayDeduction" DECIMAL(12,2) NOT NULL,
    "otPay" DECIMAL(12,2) NOT NULL,
    "additions" DECIMAL(12,2) NOT NULL,
    "gross" DECIMAL(12,2) NOT NULL,
    "epfEmployee" DECIMAL(12,2) NOT NULL,
    "epfEmployer" DECIMAL(12,2) NOT NULL,
    "etf" DECIMAL(12,2) NOT NULL,
    "advanceRecovery" DECIMAL(12,2) NOT NULL,
    "otherDeductions" DECIMAL(12,2) NOT NULL,
    "net" DECIMAL(12,2) NOT NULL,
    "breakdown" JSONB NOT NULL,
    "note" TEXT,
    "paidAt" TIMESTAMP(3),
    "paidSource" "AdvanceSource",
    "expenseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payslip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollSettings" (
    "restaurantId" TEXT NOT NULL,
    "workingDaysPerMonth" INTEGER NOT NULL DEFAULT 26,
    "hoursPerDay" DECIMAL(4,2) NOT NULL DEFAULT 8,
    "otMultiplier" DECIMAL(4,2) NOT NULL DEFAULT 1.5,
    "otEpfLiable" BOOLEAN NOT NULL DEFAULT false,
    "epfEmployeeRate" DECIMAL(5,2) NOT NULL DEFAULT 8,
    "epfEmployerRate" DECIMAL(5,2) NOT NULL DEFAULT 12,
    "etfRate" DECIMAL(5,2) NOT NULL DEFAULT 3,
    "employeeSequence" INTEGER NOT NULL DEFAULT 0,
    "advanceCategoryId" TEXT,
    "salaryCategoryId" TEXT,
    "epfEtfCategoryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollSettings_pkey" PRIMARY KEY ("restaurantId")
);

-- CreateIndex
CREATE INDEX "Employee_restaurantId_status_idx" ON "Employee"("restaurantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_restaurantId_employeeCode_key" ON "Employee"("restaurantId", "employeeCode");

-- CreateIndex
CREATE INDEX "AttendanceRecord_restaurantId_date_idx" ON "AttendanceRecord"("restaurantId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_employeeId_date_key" ON "AttendanceRecord"("employeeId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeAdvance_expenseId_key" ON "EmployeeAdvance"("expenseId");

-- CreateIndex
CREATE INDEX "EmployeeAdvance_restaurantId_employeeId_isSettled_idx" ON "EmployeeAdvance"("restaurantId", "employeeId", "isSettled");

-- CreateIndex
CREATE INDEX "EmployeeAdvance_restaurantId_employeeId_date_idx" ON "EmployeeAdvance"("restaurantId", "employeeId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeAdvance_restaurantId_idempotencyKey_key" ON "EmployeeAdvance"("restaurantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "PayrollAdjustment_restaurantId_periodMonth_idx" ON "PayrollAdjustment"("restaurantId", "periodMonth");

-- CreateIndex
CREATE INDEX "PayrollAdjustment_restaurantId_employeeId_periodMonth_idx" ON "PayrollAdjustment"("restaurantId", "employeeId", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_epfEtfExpenseId_key" ON "PayrollRun"("epfEtfExpenseId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_restaurantId_periodMonth_key" ON "PayrollRun"("restaurantId", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "Payslip_expenseId_key" ON "Payslip"("expenseId");

-- CreateIndex
CREATE INDEX "Payslip_restaurantId_employeeId_periodMonth_idx" ON "Payslip"("restaurantId", "employeeId", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "Payslip_payrollRunId_employeeId_key" ON "Payslip"("payrollRunId", "employeeId");

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollSettings" ADD CONSTRAINT "PayrollSettings_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

