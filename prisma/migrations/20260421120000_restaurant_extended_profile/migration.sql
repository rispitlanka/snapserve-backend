-- CreateEnum
CREATE TYPE "RestaurantType" AS ENUM ('FOOD_STALL', 'CASUAL_DINING', 'FINE_DINING', 'CAFE');

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "restaurantType" "RestaurantType" NOT NULL DEFAULT 'CASUAL_DINING',
ADD COLUMN     "logoUrl" TEXT,
ADD COLUMN     "addressLine1" TEXT,
ADD COLUMN     "addressLine2" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "province" TEXT,
ADD COLUMN     "postalCode" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "website" TEXT,
ADD COLUMN     "businessRegistrationNumber" TEXT,
ADD COLUMN     "taxId" TEXT;

ALTER TABLE "Restaurant" ALTER COLUMN "restaurantType" DROP DEFAULT;
