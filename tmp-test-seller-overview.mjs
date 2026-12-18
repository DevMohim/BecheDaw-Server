import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";

const WEB = "http://localhost:3000";
const API = "http://localhost:8000";
const PASSWORD = "Passw0rd!123";
const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const DAY_MS = 86_400_000;

const emails = {
  sellerA: `tmp.ov.a.${suffix}@example.com`,
  sellerB: `tmp.ov.b.${suffix}@example.com`,
  buyer: `tmp.ov.buyer.${suffix}@example.com`,
  pending: `tmp.ov.pending.${suffix}@example.com`,
  admin: `tmp.ov.admin.${suffix}@example.com`,
};
const createdEmails = Object.values(emails);
const createdUserIds = [];
const createdListingIds = [];
const createdOrderIds = [];

const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(process.env.DB_NAME);
const usersCol = db.collection("user");
const listingsCol = db.collection("listings");
const ordersCol = db.collection("orders");

const results = [];
function check(name, cond, extra = "") {
  results.push({ name, pass: Boolean(cond) });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && extra ? ` :: ${extra}` : ""}`);
}
const idStr = (v) => (v instanceof ObjectId ? v.toHexString() : String(v));

async function signUp(email, name) {
  const res = await fetch(`${WEB}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB },
    body: JSON.stringify({ name, email, password: PASSWORD }),
  });
  const cookies = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!res.ok || !cookies) throw new Error(`signUp failed ${res.status}: ${await res.text()}`);
  const user = await usersCol.findOne({ email });
  if (!user) throw new Error("user missing after signup");
  createdUserIds.push(user._id);
  return { user, cookie: cookies };
}

async function api(path, cookie) {
  const res = await fetch(`${API}${path}`, {
    headers: cookie ? { cookie } : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
function startOfUtcMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

try {
  const a = await signUp(emails.sellerA, "Overview Seller A");
  const b = await signUp(emails.sellerB, "Overview Seller B");
  const buyer = await signUp(emails.buyer, "API Buyer");
  const pendingSeller = await signUp(emails.pending, "Pending Seller");
  const admin = await signUp(emails.admin, "Admin User");

  await usersCol.updateOne({ _id: a.user._id }, { $set: { role: "seller", sellerStatus: "approved" } });
  await usersCol.updateOne({ _id: b.user._id }, { $set: { role: "seller", sellerStatus: "approved" } });
  await usersCol.updateOne({ _id: buyer.user._id }, { $set: { role: "user" } });
  await usersCol.updateOne({ _id: pendingSeller.user._id }, { $set: { role: "seller", sellerStatus: "pending" } });
  await usersCol.updateOne({ _id: admin.user._id }, { $set: { role: "admin", sellerStatus: "pending" } });

  const sellerIdA = idStr(a.user._id);
  const sellerIdB = idStr(b.user._id);
  const buyerId = idStr(buyer.user._id);

  const makeListing = async (sellerId, title, status, views, images = ["http://localhost:3000/next.svg"]) => {
    const r = await listingsCol.insertOne({
      title,
      description: "Desc",
      images,
      price: 100,
      categoryId: new ObjectId(),
      condition: "used",
      location: "Dhaka",
      sellerId: new ObjectId(sellerId),
      status,
      isFeatured: false,
      views,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    createdListingIds.push(r.insertedId);
    return idStr(r.insertedId);
  };

  const L1 = await makeListing(sellerIdA, "Live Listing One", "active", 100);
  const L2 = await makeListing(sellerIdA, "Approved Listing Two", "approved", 50);
  const L3 = await makeListing(sellerIdA, "Pending Listing Three", "pending", 500, []);
  const L4 = await makeListing(sellerIdA, "Sold Listing Four", "sold", 25);
  const L5 = await makeListing(sellerIdA, "Rejected Listing Five", "rejected", 70);
  const L6 = await makeListing(sellerIdA, "Active Listing Six", "active", 10);
  const LB = await makeListing(sellerIdB, "Seller B Listing", "active", 999);
  const missingListingId = idStr(new ObjectId());
  const missingBuyerId = idStr(new ObjectId());

  const now = new Date();
  const todayStart = startOfUtcDay(now);
  const prevMonth15 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12, 0, 0));
  const fiveMonthsAgo10 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 10, 12, 0, 0));
  const sixMonthsAgo10 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 10, 12, 0, 0));

  const baseOrder = (over = {}) => ({
    buyerId: new ObjectId(buyerId),
    sellerId: new ObjectId(sellerIdA),
    listingId: new ObjectId(L1),
    listingTitle: "Snapshot Default Title",
    listingImage: "http://localhost:3000/next.svg",
    buyerName: "Snapshot Buyer",
    buyerPhone: "01712345678",
    shippingAddress: "Dhaka",
    deliveryNote: "",
    itemPrice: 940,
    deliveryFee: 60,
    totalAmount: 1000,
    status: "pending",
    paymentStatus: "unpaid",
    createdAt: now,
    updatedAt: now,
    ...over,
  });

  const orderSpecs = [
    // O1: newest, delivered paid live listing L1, real buyer -> lookup names override snapshots
    { key: "O1", doc: baseOrder({ listingId: new ObjectId(L1), status: "delivered", paymentStatus: "paid", totalAmount: 1000, createdAt: new Date(now.getTime() - 60_000), buyerName: "Snapshot Buyer" }) },
    // O3: pending live listing L1
    { key: "O3", doc: baseOrder({ listingId: new ObjectId(L1), status: "pending", paymentStatus: "unpaid", totalAmount: 300, createdAt: new Date(now.getTime() - 120_000) }) },
    // O2: delivered unpaid, listing deleted -> snapshot fallback title/image
    { key: "O2", doc: baseOrder({ listingId: new ObjectId(missingListingId), listingTitle: "Snapshot Only Title", listingImage: "http://localhost:3000/fallback.jpg", status: "delivered", paymentStatus: "unpaid", totalAmount: 500, createdAt: new Date(now.getTime() - 180_000) }) },
    // O4: confirmed paid, buyer missing -> snapshot buyer name fallback
    { key: "O4", doc: baseOrder({ buyerId: new ObjectId(missingBuyerId), buyerName: "Ghost Buyer", status: "confirmed", paymentStatus: "paid", totalAmount: 400, createdAt: new Date(now.getTime() - 1 * DAY_MS) }) },
    // O5: shipped paid, yesterday-ish
    { key: "O5", doc: baseOrder({ status: "shipped", paymentStatus: "paid", totalAmount: 600, createdAt: new Date(now.getTime() - 2 * DAY_MS) }) },
    // O6: cancelled paid
    { key: "O6", doc: baseOrder({ status: "cancelled", paymentStatus: "paid", totalAmount: 700, createdAt: new Date(now.getTime() - 3 * DAY_MS) }) },
    // O7: delivered paid in daily oldest bucket (6 days ago)
    { key: "O7", doc: baseOrder({ listingId: new ObjectId(L4), status: "delivered", paymentStatus: "paid", totalAmount: 200, createdAt: new Date(todayStart.getTime() - 6 * DAY_MS + 3_600_000) }) },
    // O8: pending unpaid 7 days ago (outside daily, inside monthly)
    { key: "O8", doc: baseOrder({ listingId: new ObjectId(L2), status: "pending", paymentStatus: "unpaid", totalAmount: 250, createdAt: new Date(todayStart.getTime() - 7 * DAY_MS + 3_600_000) }) },
    // O9: delivered paid previous month
    { key: "O9", doc: baseOrder({ status: "delivered", paymentStatus: "paid", totalAmount: 300, createdAt: prevMonth15 }) },
    // O10: delivered paid 5 months ago (oldest monthly bucket)
    { key: "O10", doc: baseOrder({ status: "delivered", paymentStatus: "paid", totalAmount: 400, createdAt: fiveMonthsAgo10 }) },
    // O11: delivered paid 6 months ago (outside monthly window)
    { key: "O11", doc: baseOrder({ status: "delivered", paymentStatus: "paid", totalAmount: 500, createdAt: sixMonthsAgo10 }) },
  ];

  const ordersA = [];
  for (const spec of orderSpecs) {
    const r = await ordersCol.insertOne(spec.doc);
    createdOrderIds.push(r.insertedId);
    ordersA.push({ ...spec.doc, _id: r.insertedId });
  }

  const orderB = baseOrder({
    sellerId: new ObjectId(sellerIdB),
    listingId: new ObjectId(LB),
    status: "delivered",
    paymentStatus: "paid",
    totalAmount: 9999,
    createdAt: now,
  });
  const rB = await ordersCol.insertOne(orderB);
  createdOrderIds.push(rB.insertedId);

  // ---------------- Auth ----------------
  const unauth = await api("/api/dashboard/seller/overview");
  check("unauth -> 401 (both prefixes)", unauth.status === 401 && (await api("/api/v1/dashboard/seller/overview")).status === 401, `status=${unauth.status}`);
  check("buyer -> 403", (await api("/api/dashboard/seller/overview", buyer.cookie)).status === 403);
  check("admin -> 403", (await api("/api/dashboard/seller/overview", admin.cookie)).status === 403);
  check("pending seller -> 403", (await api("/api/dashboard/seller/overview", pendingSeller.cookie)).status === 403);

  // ---------------- Seller A overview ----------------
  const res = await api("/api/dashboard/seller/overview", a.cookie);
  const resV1 = await api("/api/v1/dashboard/seller/overview", a.cookie);
  check("seller A GET -> 200", res.status === 200 && res.json?.success === true && Boolean(res.json?.data), JSON.stringify(res.json));
  check("v1 alias returns same data", resV1.status === 200 && JSON.stringify(resV1.json?.data) === JSON.stringify(res.json?.data));
  const data = res.json?.data ?? {};
  const kpis = data.kpis ?? {};

  check("kpis exact", kpis.totalRevenue === 3400 && kpis.totalSales === 6 && kpis.pendingOrders === 2 && kpis.activeListings === 3, JSON.stringify(kpis));

  // Recent orders
  const recent = data.recentOrders ?? [];
  check("recent orders limited to 5, newest first", recent.length === 5 && JSON.stringify(recent.map((o) => o.totalAmount)) === JSON.stringify([1000, 300, 500, 400, 600]), JSON.stringify(recent.map((o) => o.totalAmount)));
  const [r1, r3, r2, r4, r5] = recent;
  check("recent live listing + buyer lookup", r1?.listingTitle === "Live Listing One" && r1?.buyerName === "API Buyer" && r1?.listingImage === "http://localhost:3000/next.svg" && r1?.status === "delivered" && r1?.paymentStatus === "paid" && r1?.orderId === idStr(ordersA[0]._id) && r1?.buyerId === buyerId, JSON.stringify({ t: r1?.listingTitle, b: r1?.buyerName, i: r1?.listingImage }));
  check("recent deleted listing snapshot fallback", r2?.listingTitle === "Snapshot Only Title" && r2?.listingImage === "http://localhost:3000/fallback.jpg" && r2?.buyerName === "API Buyer", JSON.stringify({ t: r2?.listingTitle, i: r2?.listingImage, b: r2?.buyerName }));
  check("recent missing buyer snapshot fallback", r4?.buyerName === "Ghost Buyer" && r4?.buyerId === missingBuyerId, JSON.stringify({ b: r4?.buyerName }));
  check("recent rows include ISO createdAt + order id", typeof r1?.createdAt === "string" && !Number.isNaN(Date.parse(r1.createdAt)) && /^#?[a-f0-9]{24}$/.test(r1?.orderId ?? "") && r3?.status === "pending" && r5?.status === "shipped", JSON.stringify({ c: r1?.createdAt, o: r1?.orderId }));

  // Top listings
  const top = data.topListings ?? [];
  check("top listings top 4 sorted by views desc", top.length === 4 && JSON.stringify(top.map((l) => l.views)) === JSON.stringify([500, 100, 70, 50]) && JSON.stringify(top.map((l) => l.title)) === JSON.stringify(["Pending Listing Three", "Live Listing One", "Rejected Listing Five", "Approved Listing Two"]), JSON.stringify(top.map((l) => [l.title, l.views])));
  check("top listing fields + null image for empty images", top[0]?.image === null && top[0]?.status === "pending" && top[1]?.image === "http://localhost:3000/next.svg" && top[1]?.price === 100 && typeof top[1]?.listingId === "string", JSON.stringify(top[0]));
  check("seller B listing excluded from top", top.every((l) => l.listingId !== LB));

  // Daily chart
  const daily = data.salesChart?.daily ?? [];
  const dailyExpected = new Map();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const key = new Date(todayStart.getTime() - offset * DAY_MS).toISOString().slice(0, 10);
    dailyExpected.set(key, { revenue: 0, orders: 0 });
  }
  for (const o of ordersA) {
    const key = o.createdAt.toISOString().slice(0, 10);
    if (!dailyExpected.has(key)) continue;
    const b = dailyExpected.get(key);
    b.orders += 1;
    if (o.paymentStatus === "paid" && !["cancelled", "refunded"].includes(o.status)) b.revenue += o.totalAmount;
  }
  check("daily chart length 7 + keys/labels", daily.length === 7 && daily.every((p) => dailyExpected.has(p.key) && typeof p.label === "string" && p.label.length > 0), JSON.stringify(daily.map((p) => p.key)));
  check("daily chart buckets exact", daily.every((p) => { const e = dailyExpected.get(p.key); return e && p.revenue === e.revenue && p.orders === e.orders; }), JSON.stringify(daily));
  check("daily today = 1000 / 3 orders", daily[6]?.revenue === 1000 && daily[6]?.orders === 3 && daily[0]?.revenue === 200 && daily[0]?.orders === 1, JSON.stringify({ last: daily[6], first: daily[0] }));

  // Monthly chart
  const monthly = data.salesChart?.monthly ?? [];
  const monthStart = startOfUtcMonth(now);
  const monthlyKeys = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - offset, 1));
    monthlyKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const monthlyExpected = new Map(monthlyKeys.map((k) => [k, { revenue: 0, orders: 0 }]));
  for (const o of ordersA) {
    const key = `${o.createdAt.getUTCFullYear()}-${String(o.createdAt.getUTCMonth() + 1).padStart(2, "0")}`;
    if (!monthlyExpected.has(key)) continue;
    const b = monthlyExpected.get(key);
    b.orders += 1;
    if (o.paymentStatus === "paid" && !["cancelled", "refunded"].includes(o.status)) b.revenue += o.totalAmount;
  }
  check("monthly chart length 6 + keys order", monthly.length === 6 && JSON.stringify(monthly.map((p) => p.key)) === JSON.stringify(monthlyKeys), JSON.stringify(monthly.map((p) => p.key)));
  check("monthly chart buckets exact", monthly.every((p) => { const e = monthlyExpected.get(p.key); return e && p.revenue === e.revenue && p.orders === e.orders; }), JSON.stringify({ actual: monthly, expected: Object.fromEntries(monthlyExpected) }));
  const expectedMonthlyRevenue = Array.from(monthlyExpected.values()).reduce((sum, b) => sum + b.revenue, 0);
  const expectedMonthlyOrders = Array.from(monthlyExpected.values()).reduce((sum, b) => sum + b.orders, 0);
  check("O11 (6 months ago) excluded from monthly totals", monthly.reduce((s, p) => s + p.revenue, 0) === expectedMonthlyRevenue && monthly.reduce((s, p) => s + p.orders, 0) === expectedMonthlyOrders && monthly.reduce((s, p) => s + p.revenue, 0) === 2900, JSON.stringify({ gotRev: monthly.reduce((s, p) => s + p.revenue, 0), expRev: expectedMonthlyRevenue }));

  // ---------------- Seller B isolation ----------------
  const resB = await api("/api/dashboard/seller/overview", b.cookie);
  const dataB = resB.json?.data ?? {};
  check("seller B only sees own data", resB.status === 200 && dataB.kpis?.totalRevenue === 9999 && dataB.kpis?.totalSales === 1 && dataB.kpis?.pendingOrders === 0 && dataB.kpis?.activeListings === 1 && dataB.recentOrders?.length === 1 && dataB.recentOrders[0].listingTitle === "Seller B Listing" && dataB.topListings?.length === 1 && dataB.topListings[0].listingId === LB, JSON.stringify({ k: dataB.kpis, r: dataB.recentOrders?.length, t: dataB.topListings?.length }));
  check("seller B not affected by A's orders/listings", dataB.recentOrders?.every((o) => o.orderId !== idStr(ordersA[0]._id)) && dataB.topListings?.every((l) => l.listingId !== L1));

  const failed = results.filter((r) => !r.pass);
  console.log(`\nRESULT: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
} finally {
  if (createdOrderIds.length) await ordersCol.deleteMany({ _id: { $in: createdOrderIds } });
  if (createdListingIds.length) await listingsCol.deleteMany({ _id: { $in: createdListingIds } });
  const leftover = await usersCol.find({ email: { $in: createdEmails } }).toArray();
  const allIds = [...new Set([...createdUserIds.map(idStr), ...leftover.map((u) => idStr(u._id))])];
  if (allIds.length) {
    const oids = allIds.map((s) => new ObjectId(s));
    for (const col of ["session", "account"]) {
      await db.collection(col).deleteMany({ $or: [{ userId: { $in: oids } }, { userId: { $in: allIds } }] });
    }
    await usersCol.deleteMany({ _id: { $in: oids } });
  }
  console.log("cleanup remaining:", JSON.stringify({
    orders: await ordersCol.countDocuments({ _id: { $in: createdOrderIds } }),
    listings: await listingsCol.countDocuments({ _id: { $in: createdListingIds } }),
    users: await usersCol.countDocuments({ email: { $in: createdEmails } }),
  }));
  await client.close();
}
