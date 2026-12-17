import { client, db } from "../config/db.js";

interface SeedCategory {
  name: string;
  slug: string;
  description: string;
}

const defaultCategories: SeedCategory[] = [
  { name: "Electronics", slug: "electronics", description: "Phones, laptops, cameras, audio and other gadgets" },
  { name: "Mobile Phones", slug: "mobile-phones", description: "Smartphones and feature phones" },
  { name: "Computers & Accessories", slug: "computers-accessories", description: "Laptops, desktops, monitors and peripherals" },
  { name: "Vehicles", slug: "vehicles", description: "Cars, motorcycles, bicycles and spare parts" },
  { name: "Property", slug: "property", description: "Apartments, houses, land and rentals" },
  { name: "Fashion & Clothing", slug: "fashion-clothing", description: "Clothing, shoes, bags and accessories" },
  { name: "Home & Living", slug: "home-living", description: "Home appliances, decor and kitchenware" },
  { name: "Furniture", slug: "furniture", description: "Beds, sofas, tables, chairs and storage" },
  { name: "Books & Education", slug: "books-education", description: "Books, stationery and learning materials" },
  { name: "Sports & Fitness", slug: "sports-fitness", description: "Sports gear, gym equipment and outdoor items" },
  { name: "Beauty & Health", slug: "beauty-health", description: "Skincare, cosmetics and health products" },
  { name: "Baby & Kids", slug: "baby-kids", description: "Toys, strollers, kidswear and baby essentials" },
  { name: "Other", slug: "other", description: "Anything that does not fit another category" },
];

const seedCategories = async () => {
  await client.connect();
  const categories = db.collection("categories");

  let inserted = 0;
  let skipped = 0;
  const now = new Date();

  for (const category of defaultCategories) {
    // Idempotent: only insert when a category with this slug/name does not exist.
    const result = await categories.updateOne(
      { slug: category.slug },
      {
        $setOnInsert: {
          ...category,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );

    if (result.upsertedCount > 0) {
      inserted += 1;
    } else {
      skipped += 1;
    }
  }

  const total = await categories.countDocuments();
  console.log(
    `Categories seeded: ${inserted} inserted, ${skipped} already existed, ${total} total.`,
  );
};

seedCategories()
  .catch((err) => {
    console.error("Failed to seed categories:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.close();
  });
