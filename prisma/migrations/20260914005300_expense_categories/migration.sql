-- CreateTable
CREATE TABLE "expense_categories" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_restaurantId_name_key" ON "expense_categories"("restaurantId", "name");

-- CreateIndex
CREATE INDEX "expense_categories_restaurantId_idx" ON "expense_categories"("restaurantId");

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed the previous built-in categories for every restaurant
INSERT INTO "expense_categories" ("id", "restaurantId", "name", "status", "createdAt", "updatedAt")
SELECT
    'expcat_' || replace(gen_random_uuid()::text, '-', ''),
    r.id,
    d.name,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Restaurant" r
CROSS JOIN (
    VALUES
        ('Cleaning'),
        ('Default'),
        ('Installments'),
        ('Kitchen'),
        ('Marketing'),
        ('Staff Salary'),
        ('Staff Utility'),
        ('Utility')
) AS d(name);

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN "categoryId" TEXT;

UPDATE "Expense" e
SET "categoryId" = c.id
FROM "expense_categories" c
WHERE c."restaurantId" = e."restaurantId"
  AND (
    (e.category::text = 'CLEANING' AND c.name = 'Cleaning')
    OR (e.category::text = 'DEFAULT' AND c.name = 'Default')
    OR (e.category::text = 'INSTALLMENTS' AND c.name = 'Installments')
    OR (e.category::text = 'KITCHEN' AND c.name = 'Kitchen')
    OR (e.category::text = 'MARKETING' AND c.name = 'Marketing')
    OR (e.category::text = 'STAFF_SALARY' AND c.name = 'Staff Salary')
    OR (e.category::text = 'STAFF_UTILITY' AND c.name = 'Staff Utility')
    OR (e.category::text = 'UTILITY' AND c.name = 'Utility')
  );

UPDATE "Expense" e
SET "categoryId" = c.id
FROM "expense_categories" c
WHERE e."categoryId" IS NULL
  AND c."restaurantId" = e."restaurantId"
  AND c.name = 'Default';

ALTER TABLE "Expense" ALTER COLUMN "categoryId" SET NOT NULL;

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Expense" DROP COLUMN "category";

DROP TYPE "ExpenseCategory";
