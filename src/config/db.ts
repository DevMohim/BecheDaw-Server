import { MongoClient, Db } from "mongodb";
import env from "./env.js";

const uri = env.MONGODB_URI;
if (!uri) {
  throw new Error("MONGODB_URI is not defined in the environment variables.");
}

export const client = new MongoClient(uri);

export const db: Db = client.db(env.DB_NAME);

const createIndexes = async () => {
  const ordersCollection = db.collection("orders");
  const paymentsCollection = db.collection("payments");

  await ordersCollection.createIndex({
    buyerId: 1,
    createdAt: -1,
  });

  await ordersCollection.createIndex({
    buyerId: 1,
    status: 1,
    createdAt: -1,
  });

  await ordersCollection.createIndex({
    sellerId: 1,
    createdAt: -1,
  });

  await ordersCollection.createIndex({
    sellerId: 1,
    status: 1,
    createdAt: -1,
  });

  await paymentsCollection.createIndex({ transactionId: 1 }, { unique: true });

  const listingsCollection = db.collection("listings");

  await listingsCollection.createIndex({
    sellerId: 1,
    views: -1,
  });

  await listingsCollection.createIndex({
    sellerId: 1,
    status: 1,
  });

  await listingsCollection.createIndex({
    sellerId: 1,
    createdAt: -1,
  });

  await listingsCollection.createIndex({
    status: 1,
    isFeatured: 1,
    createdAt: -1,
  });

  const wishListsCollection = db.collection("wishLists");

  // One row per (user, listing) keeps toggles idempotent.
  await wishListsCollection.createIndex(
    { userId: 1, listingId: 1 },
    { unique: true },
  );

  await wishListsCollection.createIndex({ userId: 1, createdAt: -1 });

  const categoriesCollection = db.collection("categories");

  await categoriesCollection.createIndex({ slug: 1 }, { unique: true });

  const sellerApplicationsCollection = db.collection(
    "sellerApplications",
  );

  // One current application per user; rejected applicants can reapply.
  await sellerApplicationsCollection.createIndex(
    { userId: 1 },
    { unique: true },
  );

  await sellerApplicationsCollection.createIndex({
    status: 1,
    submittedAt: -1,
  });

  const reviewsCollection = db.collection("reviews");

  // Strictly one review per delivered order.
  await reviewsCollection.createIndex({ orderId: 1 }, { unique: true });
  await reviewsCollection.createIndex({ sellerId: 1, createdAt: -1 });
  await reviewsCollection.createIndex({ listingId: 1, createdAt: -1 });
  await reviewsCollection.createIndex({ reviewerId: 1, createdAt: -1 });

  console.log("Database Indexes Created");
};

export async function connectToMongoDB(): Promise<MongoClient> {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    await createIndexes()
    return client;
  } catch (err) {
    console.error("MongoDB connection failed:", err);
    throw err;
  }
}




// const createIndexes = async () => {
//   await db
//     .collection(COLLECTIONS.USERS)
//     .createIndexes([{ key: { email: 1 }, unique: true }, { key: { role: 1 } }]);

//   await db.collection(COLLECTIONS.CATEGORIES).createIndexes([
//     { key: { slug: 1 }, unique: true },
//     { key: { name: 1 }, unique: true },
//   ]);

//   await db
//     .collection(COLLECTIONS.LISTINGS)
//     .createIndexes([
//       { key: { title: "text", description: "text" } },
//       { key: { categoryId: 1 } },
//       { key: { sellerId: 1 } },
//       { key: { status: 1 } },
//       { key: { location: 1 } },
//       { key: { price: 1 } },
//       { key: { createdAt: -1 } },
//       { key: { views: -1 } },
//     ]);

//   await db
//     .collection(COLLECTIONS.ORDERS)
//     .createIndexes([
//       { key: { buyerId: 1 } },
//       { key: { sellerId: 1 } },
//       { key: { listingId: 1 } },
//       { key: { status: 1 } },
//     ]);

//   await db
//     .collection(COLLECTIONS.PAYMENTS)
//     .createIndexes([
//       { key: { transactionId: 1 }, unique: true },
//       { key: { orderId: 1 } },
//     ]);

//   await db
//     .collection(COLLECTIONS.REVIEWS)
//     .createIndexes([
//       { key: { orderId: 1 }, unique: true },
//       { key: { sellerId: 1 } },
//       { key: { listingId: 1 } },
//     ]);

//   await db
//     .collection(COLLECTIONS.SELLER_APPLICATIONS)
//     .createIndexes([{ key: { userId: 1 } }, { key: { status: 1 } }]);

//   await db
//     .collection(COLLECTIONS.NOTIFICATIONS)
//     .createIndexes([{ key: { userId: 1, isRead: 1 } }]);
// };
