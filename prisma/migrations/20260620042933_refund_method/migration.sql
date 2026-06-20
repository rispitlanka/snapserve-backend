-- AlterTable
ALTER TABLE "OrderRefund" ADD COLUMN     "method" "OrderPayMethod" NOT NULL DEFAULT 'CASH';
