import { ObjectId, type Document } from "mongodb";
import { hashPassword } from "better-auth/crypto";

import { client, db } from "../config/db.js";

interface DemoAccount {
  email: string;
  password: string;
  name: string;
  role: "admin" | "seller" | "user";
  sellerStatus?: "approved";
  businessName?: string;
  businessDescription?: string;
  phone?: string;
  address?: string;
}

/**
 * Accounts documented in web/README.md. Keep the two files in sync.
 * Idempotent: re-running updates the role/status and resets the password so
 * the documented credentials always work.
 */
const demoAccounts: DemoAccount[] = [
  {
    email: "admin.tony@gmail.com",
    password: "Admin@stark",
    name: "Tony Stark",
    role: "admin",
  },
  {
    email: "seller@bechedaw.com",
    password: "Seller@123",
    name: "BecheDaw Demo Seller",
    role: "seller",
    sellerStatus: "approved",
    businessName: "BecheDaw Demo Store",
    businessDescription:
      "Approved demo seller account for testing listings, sales and dashboards.",
    phone: "+8801700000001",
    address: "Dhaka, Bangladesh",
  },
  {
    email: "buyer@bechedaw.com",
    password: "Buyer@123",
    name: "BecheDaw Demo Buyer",
    role: "user",
    phone: "+8801700000002",
    address: "Dhaka, Bangladesh",
  },
];

const seedDemo = async () => {
  await client.connect();
  const users = db.collection("user");
  const accounts = db.collection("account");
  const now = new Date();

  let created = 0;
  let updated = 0;

  for (const demo of demoAccounts) {
    const existing = await users.findOne({ email: demo.email });
    const userId = existing?._id ?? new ObjectId();
    const passwordHash = await hashPassword(demo.password);

    const fields: Document = {
      name: existing?.name ?? demo.name,
      email: demo.email,
      emailVerified: true,
      role: demo.role,
      isBanned: false,
      updatedAt: now,
    };

    if (demo.sellerStatus) fields.sellerStatus = demo.sellerStatus;
    if (demo.businessName) fields.businessName = demo.businessName;
    if (demo.businessDescription)
      fields.businessDescription = demo.businessDescription;
    if (demo.phone) fields.phone = demo.phone;
    if (demo.address) fields.address = demo.address;

    const userUpdate: Document = {
      $set: fields,
      $setOnInsert: { _id: userId, createdAt: now },
    };
    if (!demo.sellerStatus) userUpdate.$unset = { sellerStatus: "" };

    await users.updateOne({ _id: userId }, userUpdate, { upsert: true });

    const accountUpdate: Document = {
      $set: {
        accountId: String(userId),
        providerId: "credential",
        userId,
        password: passwordHash,
        updatedAt: now,
      },
      $setOnInsert: { _id: new ObjectId(), createdAt: now },
    };

    // One credential account per Better Auth user (providerId + accountId).
    await accounts.updateOne(
      { providerId: "credential", accountId: String(userId) },
      accountUpdate,
      { upsert: true },
    );

    if (existing) updated += 1;
    else created += 1;

    console.log(
      `${existing ? "Updated" : "Created"} ${demo.role} demo account: ${demo.email}`,
    );
  }

  console.log(
    `Demo accounts seeded: ${created} created, ${updated} updated.`,
  );
};

seedDemo()
  .catch((err) => {
    console.error("Failed to seed demo accounts:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.close();
  });
