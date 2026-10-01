/**
 * Seed Bunstop categories, menu items, and Bites & Treats add-ons.
 *
 * "Bites & Treats" is a section label only — it is not created as a category.
 * Extra Cheese and Extra Egg (LKR 150 each) are attached only to items in
 * Appetizer, Waffles, Conde, Burger, Submarine, Shawarma, and Sandwiches.
 *
 * Safe to re-run: existing categories, items, and add-ons are updated in place.
 * Menu SKUs are assigned in list order: 00001, 00002, … through the last item.
 *
 * Usage:
 *   npx dotenv -e .env -- ts-node scripts/seed-bunstop-menu.ts
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { MenuType, Prisma, PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';

let prisma: PrismaClient;

const RESTAURANT_ID = 'bunstop';
const ADMIN_NAME = 'admin';
const ADMIN_PASSWORD = '12345678';

const MENU_TYPES: MenuType[] = [
  MenuType.DINEIN,
  MenuType.TAKE_AWAY,
  MenuType.DELIVERY,
];

const BITES_ADDONS: Array<{ name: string; price: number }> = [
  { name: 'Extra Cheese', price: 150 },
  { name: 'Extra Egg', price: 150 },
];

type MenuSeedItem = { name: string; price: number };

type MenuSeedCategory = {
  name: string;
  items: MenuSeedItem[];
  /** Attach Extra Cheese / Extra Egg when true. */
  bitesAndTreats?: boolean;
};

const CATEGORIES: MenuSeedCategory[] = [
  {
    name: 'Juices',
    items: [
      { name: 'Lime Juice', price: 250 },
      { name: 'Pineapple Juice', price: 300 },
      { name: 'Lime and Mint Juice', price: 300 },
      { name: 'Lime and Ginger Juice', price: 350 },
      { name: 'Papaya Juice', price: 350 },
      { name: 'Mango Juice', price: 400 },
      { name: 'Passion Fruit Juice', price: 400 },
      { name: 'Wood Apple Juice', price: 400 },
      { name: 'Orange Juice', price: 450 },
      { name: 'Apple Juice', price: 500 },
    ],
  },
  {
    name: 'Bubble Blast',
    items: [
      { name: 'Bubble Mint', price: 600 },
      { name: 'Guava Bubble Juice', price: 600 },
      { name: 'Blueberry Bubble Juice', price: 600 },
      { name: 'Chocolate Bubble Shake', price: 600 },
      { name: 'Vanilla Bubble Milkshake', price: 600 },
      { name: 'Strawberry Bubble Shake', price: 600 },
    ],
  },
  {
    name: 'Lassi',
    items: [
      { name: 'Sweet Lassi', price: 350 },
      { name: 'Salted Lassi', price: 350 },
      { name: 'Mango Lassi', price: 450 },
      { name: 'Banana Lassi', price: 450 },
    ],
  },
  {
    name: 'Coffee',
    items: [
      { name: 'Ice Latte', price: 350 },
      { name: 'Ice Milo', price: 450 },
      { name: 'Dolgona Coffee', price: 500 },
    ],
  },
  {
    name: 'Mojito',
    items: [
      { name: 'Classic Mojito', price: 350 },
      { name: 'Virgin Mojito', price: 350 },
      { name: 'Blue Lagoon Mojito', price: 400 },
      { name: 'Peach Ice Tea Mojito', price: 400 },
      { name: 'Pineapple Mojito', price: 400 },
      { name: 'Passion Fruit Mojito', price: 400 },
      { name: 'Lemon Iced Tea Mojito', price: 450 },
      { name: 'Guava Mojito', price: 450 },
    ],
  },
  {
    name: 'Milkshake',
    items: [
      { name: 'Mango Milkshake', price: 500 },
      { name: 'Dairy Milkshake', price: 500 },
      { name: 'Fruit and Nut Shake', price: 600 },
      { name: 'Oreo Shake', price: 600 },
      { name: 'KitKat Shake', price: 700 },
      { name: 'Royal Falooda', price: 700 },
      { name: 'Nutella Shake', price: 800 },
    ],
  },
  {
    name: 'Tea',
    items: [
      { name: 'Nestea', price: 100 },
      { name: 'Milo Tea', price: 100 },
      { name: 'Ginger Plane Tea', price: 60 },
      { name: 'Cinnamon Plane Tea', price: 60 },
    ],
  },
  {
    name: 'Appetizer',
    bitesAndTreats: true,
    items: [
      { name: 'Fish patties', price: 60 },
      { name: 'Chicken patties', price: 70 },
      { name: 'Chicken samosa', price: 80 },
      { name: 'Chicken rolls', price: 100 },
      { name: 'Chicken kebab Stick', price: 100 },
      { name: 'Chicken tandoori Stick', price: 100 },
      { name: 'Chicken meatballs (10pcs)', price: 200 },
      { name: 'Chicken nuggets (10pcs)', price: 200 },
      { name: 'Sausage fry (5pcs)', price: 250 },
      { name: 'Popcorn chicken (100g)', price: 300 },
      { name: 'Gobi fry (300g)', price: 300 },
      { name: 'Onion pakoda (300g)', price: 300 },
      { name: 'Chicken pakoda (300g)', price: 400 },
      { name: 'Mushroom fry (300g)', price: 350 },
      { name: 'Chicken fingers (10pcs)', price: 400 },
      { name: 'Chicken kochi bites (10pcs)', price: 400 },
      { name: 'Cheese balls', price: 400 },
      { name: 'French fries (150g)', price: 450 },
      { name: 'Chicken strips (4pcs)', price: 600 },
    ],
  },
  {
    name: 'Waffles',
    bitesAndTreats: true,
    items: [
      { name: 'Classic Waffle', price: 250 },
      { name: 'Chocolate Waffle', price: 300 },
      { name: 'Strawberry Waffle', price: 400 },
      { name: 'Nutella Waffle', price: 500 },
      { name: 'Belgium Nutella Waffle', price: 600 },
    ],
  },
  {
    name: 'Conde',
    bitesAndTreats: true,
    items: [
      { name: 'Chocolate Conde', price: 500 },
      { name: 'Cheese Conde', price: 500 },
      { name: 'Strawberry Conde', price: 500 },
    ],
  },
  {
    name: 'Burger',
    bitesAndTreats: true,
    items: [
      { name: 'Egg Burger', price: 300 },
      { name: 'Chicken Burger', price: 450 },
      { name: 'Crispy Chicken Burger', price: 700 },
      { name: 'Special Burger', price: 1000 },
    ],
  },
  {
    name: 'Submarine',
    bitesAndTreats: true,
    items: [
      { name: 'Chicken Submarine', price: 350 },
      { name: 'Crispy Submarine', price: 500 },
      { name: 'Special Submarine', price: 600 },
    ],
  },
  {
    name: 'Shawarma',
    bitesAndTreats: true,
    items: [{ name: 'Chicken Shawarma', price: 700 }],
  },
  {
    name: 'Sandwiches',
    bitesAndTreats: true,
    items: [
      { name: 'Chicken Sandwich', price: 400 },
      { name: 'Club Sandwich', price: 800 },
    ],
  },
];

function formatSku(sequence: number): string {
  return String(sequence).padStart(5, '0');
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set.');
  }
  prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      ssl: { rejectUnauthorized: false },
    }),
  });

  const restaurant = await prisma.restaurant.findFirst({
    where: { id: { equals: RESTAURANT_ID, mode: 'insensitive' } },
    select: { id: true, name: true, isActive: true },
  });
  if (!restaurant) {
    throw new Error(`Restaurant "${RESTAURANT_ID}" was not found.`);
  }
  if (!restaurant.isActive) {
    throw new Error(`Restaurant "${restaurant.id}" is inactive.`);
  }

  const admin = await prisma.user.findFirst({
    where: {
      restaurantId: { equals: restaurant.id, mode: 'insensitive' },
      name: { equals: ADMIN_NAME, mode: 'insensitive' },
      role: Role.RESTAURANT_ADMIN,
    },
    select: { id: true, name: true, passwordHash: true, isActive: true },
  });
  if (!admin) {
    throw new Error(
      `Restaurant admin "${ADMIN_NAME}" was not found for "${restaurant.id}".`,
    );
  }
  if (!admin.isActive) {
    throw new Error(`Restaurant admin "${admin.name}" is inactive.`);
  }
  const passwordOk = await bcrypt.compare(ADMIN_PASSWORD, admin.passwordHash);
  if (!passwordOk) {
    throw new Error('Restaurant admin password did not match.');
  }

  console.log(
    `Seeding menu for ${restaurant.name} (${restaurant.id}) as ${admin.name}.`,
  );

  const addonIds = new Map<string, string>();
  for (const addon of BITES_ADDONS) {
    const existing = await prisma.addon.findFirst({
      where: {
        restaurantId: restaurant.id,
        name: { equals: addon.name, mode: 'insensitive' },
      },
      select: { id: true },
    });
    const row = existing
      ? existing
      : await prisma.addon.create({
          data: { restaurantId: restaurant.id, name: addon.name },
          select: { id: true },
        });
    addonIds.set(addon.name, row.id);
    console.log(`${existing ? 'Addon exists' : 'Created addon'}: ${addon.name}`);
  }

  let categoriesTouched = 0;
  let itemsTouched = 0;
  let addonLinks = 0;
  let skuSequence = 0;

  // Clear current SKUs first so renumbering cannot collide on the unique key.
  await prisma.menuItem.updateMany({
    where: {
      restaurantId: restaurant.id,
      name: {
        in: CATEGORIES.flatMap((category) =>
          category.items.map((item) => item.name),
        ),
      },
    },
    data: { sku: null },
  });

  for (const category of CATEGORIES) {
    const existingCategory = await prisma.menuCategory.findFirst({
      where: {
        restaurantId: restaurant.id,
        name: { equals: category.name, mode: 'insensitive' },
      },
      select: { id: true, status: true },
    });
    const categoryRow = existingCategory
      ? await prisma.menuCategory.update({
          where: { id: existingCategory.id },
          data: { status: true },
          select: { id: true },
        })
      : await prisma.menuCategory.create({
          data: {
            restaurantId: restaurant.id,
            name: category.name,
            status: true,
          },
          select: { id: true },
        });
    categoriesTouched += 1;
    console.log(
      `${existingCategory ? 'Category exists' : 'Created category'}: ${category.name} (${category.items.length} items)`,
    );

    for (const item of category.items) {
      skuSequence += 1;
      const sku = formatSku(skuSequence);
      const price = new Prisma.Decimal(item.price.toFixed(2));
      const existingItem = await prisma.menuItem.findFirst({
        where: {
          restaurantId: restaurant.id,
          name: { equals: item.name, mode: 'insensitive' },
        },
        select: { id: true },
      });

      const menuItem = existingItem
        ? await prisma.menuItem.update({
            where: { id: existingItem.id },
            data: {
              sku,
              categoryId: categoryRow.id,
              menuTypes: MENU_TYPES,
              cost: price,
              status: true,
              kotEnabled: true,
            },
            select: { id: true },
          })
        : await prisma.menuItem.create({
            data: {
              restaurantId: restaurant.id,
              sku,
              name: item.name,
              categoryId: categoryRow.id,
              menuTypes: MENU_TYPES,
              kotEnabled: true,
              cost: price,
              status: true,
            },
            select: { id: true },
          });
      itemsTouched += 1;

      if (category.bitesAndTreats) {
        for (const addon of BITES_ADDONS) {
          const addonId = addonIds.get(addon.name);
          if (!addonId) {
            throw new Error(`Addon "${addon.name}" was not created.`);
          }
          await prisma.menuItemAddon.upsert({
            where: {
              menuItemId_addonId: {
                menuItemId: menuItem.id,
                addonId,
              },
            },
            update: {
              addonsPrice: new Prisma.Decimal(addon.price.toFixed(2)),
            },
            create: {
              menuItemId: menuItem.id,
              addonId,
              addonsPrice: new Prisma.Decimal(addon.price.toFixed(2)),
            },
          });
          addonLinks += 1;
        }
      }
    }
  }

  console.log(
    `Done. Categories: ${categoriesTouched}, items: ${itemsTouched}, SKUs ${formatSku(1)}–${formatSku(skuSequence)}, bites add-on links: ${addonLinks}.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma?.$disconnect();
  });
