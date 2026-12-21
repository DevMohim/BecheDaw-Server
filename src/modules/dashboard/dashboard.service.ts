import type { Request } from "express";
import { ObjectId, type Document } from "mongodb";

import {
  categoriesCollection,
  listingsCollection,
  ordersCollection,
  reviewsCollection,
  userCollection,
  wishListsCollection,
} from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import {
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  type OrderPaymentStatus,
  type OrderStatus,
} from "../order/order.interface.js";
import type {
  AdminOverviewData,
  SellerOverviewData,
  SellerOverviewKpis,
  SellerOverviewRecentOrder,
  SellerOverviewTopListing,
  SellerSalesChartPoint,
  UserOverviewData,
  UserOverviewRecentOrder,
} from "./dashboard.interface.js";

const DAY_MS = 86_400_000;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * Revenue is recognised on paid orders that were not cancelled or refunded,
 * matching the Revenue figure shown on the seller's "My Sales" page.
 */
const REVENUE_CONDITION = {
  $and: [
    { $eq: ["$paymentStatus", "paid"] },
    {
      $not: [{ $in: ["$status", ["cancelled", "refunded"]] }],
    },
  ],
};

const toStringValue = (value: unknown): string =>
  typeof value === "string" ? value : "";

const toIdString = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value && typeof value === "object" && "$oid" in value) {
    return String((value as { $oid: unknown }).$oid);
  }
  return "";
};

const toNumberValue = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
};

const getImageUrl = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim() || null;
  if (value && typeof value === "object" && "url" in value) {
    const url = (value as { url?: unknown }).url;
    return typeof url === "string" && url.trim() ? url.trim() : null;
  }
  return null;
};

const startOfUtcDay = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const startOfUtcMonth = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));

interface ChartBucket {
  key: string;
  label: string;
}

function buildDailyBuckets(now: Date): { buckets: ChartBucket[]; start: Date; end: Date } {
  const todayStart = startOfUtcDay(now);
  const buckets: ChartBucket[] = [];

  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(todayStart.getTime() - offset * DAY_MS);
    buckets.push({
      key: day.toISOString().slice(0, 10),
      label: `${day.getUTCDate()} ${MONTH_NAMES[day.getUTCMonth()]}`,
    });
  }

  return {
    buckets,
    start: new Date(todayStart.getTime() - 6 * DAY_MS),
    end: new Date(todayStart.getTime() + DAY_MS),
  };
}

function buildMonthlyBuckets(now: Date): { buckets: ChartBucket[]; start: Date; end: Date } {
  const currentMonthStart = startOfUtcMonth(now);
  const buckets: ChartBucket[] = [];

  for (let offset = 5; offset >= 0; offset -= 1) {
    const month = new Date(
      Date.UTC(
        currentMonthStart.getUTCFullYear(),
        currentMonthStart.getUTCMonth() - offset,
        1,
      ),
    );
    buckets.push({
      key: `${month.getUTCFullYear()}-${String(month.getUTCMonth() + 1).padStart(2, "0")}`,
      label: `${MONTH_NAMES[month.getUTCMonth()]} ${month.getUTCFullYear()}`,
    });
  }

  return {
    buckets,
    start: new Date(
      Date.UTC(
        currentMonthStart.getUTCFullYear(),
        currentMonthStart.getUTCMonth() - 5,
        1,
      ),
    ),
    end: new Date(
      Date.UTC(
        currentMonthStart.getUTCFullYear(),
        currentMonthStart.getUTCMonth() + 1,
        1,
      ),
    ),
  };
}

interface RawChartRow {
  _id?: unknown;
  revenue?: unknown;
  orders?: unknown;
}

async function getChartBuckets(
  sellerId: ObjectId,
  buckets: ChartBucket[],
  start: Date,
  end: Date,
  dateFormat: string,
): Promise<SellerSalesChartPoint[]> {
  const rows = (await ordersCollection
    .aggregate([
      {
        $match: {
          sellerId,
          createdAt: { $gte: start, $lt: end },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: dateFormat,
              date: "$createdAt",
              timezone: "UTC",
            },
          },
          revenue: {
            $sum: {
              $cond: [
                REVENUE_CONDITION,
                { $ifNull: ["$itemPrice", 0] },
                0,
              ],
            },
          },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ])
    .toArray()) as RawChartRow[];

  const byKey = new Map<string, { revenue: number; orders: number }>();
  for (const row of rows) {
    const key = toStringValue(row._id);
    if (!key) continue;
    byKey.set(key, {
      revenue: Math.max(0, toNumberValue(row.revenue)),
      orders: Math.max(0, Math.trunc(toNumberValue(row.orders))),
    });
  }

  return buckets.map((bucket) => {
    const match = byKey.get(bucket.key);
    return {
      key: bucket.key,
      label: bucket.label,
      revenue: match?.revenue ?? 0,
      orders: match?.orders ?? 0,
    };
  });
}

interface RawRecentOrder {
  _id?: unknown;
  listingId?: unknown;
  listingTitle?: unknown;
  listingImage?: unknown;
  listingDocTitle?: unknown;
  listingDocImage?: unknown;
  buyerId?: unknown;
  buyerName?: unknown;
  buyerDocName?: unknown;
  totalAmount?: unknown;
  status?: unknown;
  paymentStatus?: unknown;
  createdAt?: unknown;
}

function toRecentOrder(raw: RawRecentOrder): SellerOverviewRecentOrder {
  const listingTitle =
    toStringValue(raw.listingDocTitle).trim() ||
    toStringValue(raw.listingTitle).trim() ||
    "Listing unavailable";

  const listingImage =
    getImageUrl(raw.listingDocImage) ?? getImageUrl(raw.listingImage);

  const buyerName =
    toStringValue(raw.buyerDocName).trim() ||
    toStringValue(raw.buyerName).trim() ||
    "Buyer unavailable";

  const rawStatus = toStringValue(raw.status);
  const status: OrderStatus = (ORDER_STATUSES as readonly string[]).includes(
    rawStatus,
  )
    ? (rawStatus as OrderStatus)
    : "pending";

  const rawPaymentStatus = toStringValue(raw.paymentStatus);
  const paymentStatus: OrderPaymentStatus = (
    ORDER_PAYMENT_STATUSES as readonly string[]
  ).includes(rawPaymentStatus)
    ? (rawPaymentStatus as OrderPaymentStatus)
    : "unpaid";

  return {
    orderId: toIdString(raw._id),
    listingId: toIdString(raw.listingId),
    listingTitle,
    listingImage,
    buyerId: toIdString(raw.buyerId),
    buyerName,
    totalAmount: toNumberValue(raw.totalAmount),
    status,
    paymentStatus,
    createdAt: toIsoString(raw.createdAt),
  };
}

interface RawTopListing {
  _id?: unknown;
  title?: unknown;
  image?: unknown;
  price?: unknown;
  status?: unknown;
  views?: unknown;
  createdAt?: unknown;
}

function toTopListing(raw: RawTopListing): SellerOverviewTopListing {
  return {
    listingId: toIdString(raw._id),
    title: toStringValue(raw.title).trim() || "Untitled listing",
    image: getImageUrl(raw.image),
    price: toNumberValue(raw.price),
    status: toStringValue(raw.status).trim() || "pending",
    views: Math.max(0, Math.trunc(toNumberValue(raw.views))),
    createdAt: toIsoString(raw.createdAt),
  };
}

/**
 * Aggregates everything shown on the approved seller's overview page.
 * Every query is scoped to `sellerId === req.user.id`; revenue is recognised
 * for paid orders that are not cancelled/refunded, completed sales count
 * delivered orders, and "active" listings are live on the marketplace
 * (`active` or `approved`).
 */
export const getSellerOverview = async (
  req: Request,
): Promise<SellerOverviewData> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "seller") {
    throw new AppError(403, "Only sellers can view their dashboard overview.");
  }

  if (req.user.sellerStatus !== "approved") {
    throw new AppError(
      403,
      "Your seller account must be approved to view this dashboard.",
    );
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const sellerId = new ObjectId(req.user.id);
  const now = new Date();

  const [orderFacetRow] = await ordersCollection
    .aggregate([
      { $match: { sellerId } },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalRevenue: {
                  $sum: {
                    $cond: [
                      REVENUE_CONDITION,
                      { $ifNull: ["$itemPrice", 0] },
                      0,
                    ],
                  },
                },
                pendingOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
                },
                totalSales: {
                  $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
                },
              },
            },
          ],
          recent: [
            { $sort: { createdAt: -1 } },
            { $limit: 5 },
            {
              $lookup: {
                from: listingsCollection.collectionName,
                localField: "listingId",
                foreignField: "_id",
                as: "listing",
              },
            },
            {
              $lookup: {
                from: userCollection.collectionName,
                localField: "buyerId",
                foreignField: "_id",
                as: "buyer",
              },
            },
            {
              $project: {
                _id: 1,
                listingId: 1,
                listingTitle: 1,
                listingImage: 1,
                listingDocTitle: { $arrayElemAt: ["$listing.title", 0] },
                listingDocImage: { $arrayElemAt: ["$listing.images", 0] },
                buyerId: 1,
                buyerName: 1,
                buyerDocName: { $arrayElemAt: ["$buyer.name", 0] },
                totalAmount: 1,
                status: 1,
                paymentStatus: 1,
                createdAt: 1,
              },
            },
          ],
        },
      },
    ])
    .toArray();

  const orderFacet = (orderFacetRow ?? {}) as {
    summary?: {
      totalRevenue?: unknown;
      pendingOrders?: unknown;
      totalSales?: unknown;
    }[];
    recent?: RawRecentOrder[];
  };

  const listingFacetRow = await listingsCollection
    .aggregate([
      { $match: { sellerId } },
      {
        $facet: {
          activeCount: [
            { $match: { status: { $in: ["active", "approved"] } } },
            { $count: "count" },
          ],
          top: [
            { $addFields: { views: { $ifNull: ["$views", 0] } } },
            { $sort: { views: -1, createdAt: -1 } },
            { $limit: 4 },
            {
              $project: {
                _id: 1,
                title: 1,
                image: { $arrayElemAt: ["$images", 0] },
                price: 1,
                status: 1,
                views: 1,
                createdAt: 1,
              },
            },
          ],
        },
      },
    ])
    .toArray();

  const listingFacet = (listingFacetRow[0] ?? {}) as {
    activeCount?: { count?: unknown }[];
    top?: RawTopListing[];
  };

  const dailyBuckets = buildDailyBuckets(now);
  const monthlyBuckets = buildMonthlyBuckets(now);

  const [daily, monthly] = await Promise.all([
    getChartBuckets(
      sellerId,
      dailyBuckets.buckets,
      dailyBuckets.start,
      dailyBuckets.end,
      "%Y-%m-%d",
    ),
    getChartBuckets(
      sellerId,
      monthlyBuckets.buckets,
      monthlyBuckets.start,
      monthlyBuckets.end,
      "%Y-%m",
    ),
  ]);

  const rawSummary = orderFacet.summary?.[0];
  const kpis: SellerOverviewKpis = {
    totalRevenue: Math.max(0, toNumberValue(rawSummary?.totalRevenue)),
    activeListings: Math.max(
      0,
      Math.trunc(toNumberValue(listingFacet.activeCount?.[0]?.count)),
    ),
    pendingOrders: Math.max(
      0,
      Math.trunc(toNumberValue(rawSummary?.pendingOrders)),
    ),
    totalSales: Math.max(0, Math.trunc(toNumberValue(rawSummary?.totalSales))),
  };

  return {
    kpis,
    salesChart: { daily, monthly },
    recentOrders: (orderFacet.recent ?? []).map(toRecentOrder),
    topListings: (listingFacet.top ?? []).map(toTopListing),
  };
};

function toUserRecentOrder(raw: RawRecentOrder): UserOverviewRecentOrder {
  const listingTitle =
    toStringValue(raw.listingDocTitle).trim() ||
    toStringValue(raw.listingTitle).trim() ||
    "Listing unavailable";

  const listingImage =
    getImageUrl(raw.listingDocImage) ?? getImageUrl(raw.listingImage);

  const rawStatus = toStringValue(raw.status);
  const status: OrderStatus = (ORDER_STATUSES as readonly string[]).includes(
    rawStatus,
  )
    ? (rawStatus as OrderStatus)
    : "pending";

  const rawPaymentStatus = toStringValue(raw.paymentStatus);
  const paymentStatus: OrderPaymentStatus = (
    ORDER_PAYMENT_STATUSES as readonly string[]
  ).includes(rawPaymentStatus)
    ? (rawPaymentStatus as OrderPaymentStatus)
    : "unpaid";

  return {
    orderId: toIdString(raw._id),
    listingId: toIdString(raw.listingId),
    listingTitle,
    listingImage,
    totalAmount: toNumberValue(raw.totalAmount),
    status,
    paymentStatus,
    createdAt: toIsoString(raw.createdAt),
  };
}

/**
 * Aggregates the signed-in buyer's overview: order totals, amount spent
 * (paid, non-cancelled/refunded orders), wishlist size, reviews written,
 * and the five most recent orders. Everything is scoped to `req.user.id`.
 */
export const getUserOverview = async (
  req: Request,
): Promise<UserOverviewData> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const buyerId = new ObjectId(req.user.id);

  const [orderFacetRow, wishlistItems, reviewsWritten] = await Promise.all([
    ordersCollection
      .aggregate([
        { $match: { buyerId } },
        {
          $facet: {
            summary: [
              {
                $group: {
                  _id: null,
                  totalOrders: { $sum: 1 },
                  amountSpent: {
                    $sum: {
                      $cond: [
                        REVENUE_CONDITION,
                        { $ifNull: ["$totalAmount", 0] },
                        0,
                      ],
                    },
                  },
                },
              },
            ],
            recent: [
              { $sort: { createdAt: -1 } },
              { $limit: 5 },
              {
                $lookup: {
                  from: listingsCollection.collectionName,
                  localField: "listingId",
                  foreignField: "_id",
                  as: "listing",
                },
              },
              {
                $project: {
                  _id: 1,
                  listingId: 1,
                  listingTitle: 1,
                  listingImage: 1,
                  listingDocTitle: { $arrayElemAt: ["$listing.title", 0] },
                  listingDocImage: { $arrayElemAt: ["$listing.images", 0] },
                  totalAmount: 1,
                  status: 1,
                  paymentStatus: 1,
                  createdAt: 1,
                },
              },
            ],
          },
        },
      ])
      .toArray(),
    wishListsCollection.countDocuments({ userId: buyerId }),
    reviewsCollection.countDocuments({ reviewerId: buyerId }),
  ]);

  const orderFacet = (orderFacetRow[0] ?? {}) as {
    summary?: {
      totalOrders?: unknown;
      amountSpent?: unknown;
    }[];
    recent?: RawRecentOrder[];
  };

  const rawSummary = orderFacet.summary?.[0];

  return {
    kpis: {
      totalOrders: Math.max(
        0,
        Math.trunc(toNumberValue(rawSummary?.totalOrders)),
      ),
      amountSpent: Math.max(0, toNumberValue(rawSummary?.amountSpent)),
      wishlistItems: Math.max(0, Math.trunc(toNumberValue(wishlistItems))),
      reviewsWritten: Math.max(0, Math.trunc(toNumberValue(reviewsWritten))),
    },
    recentOrders: (orderFacet.recent ?? []).map(toUserRecentOrder),
  };
};

/**
 * Platform-wide admin overview, computed with MongoDB aggregations/counts:
 * users, approved/pending sellers, listings, paid order revenue, and
 * category usage. Only admins may access these platform metrics.
 */
export const getAdminOverview = async (
  req: Request,
): Promise<AdminOverviewData> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "admin") {
    throw new AppError(403, "Only admins can view the admin overview.");
  }

  const [
    totalUsers,
    bannedUsers,
    totalSellers,
    approvedSellers,
    pendingSellers,
    totalListings,
    pendingListings,
    totalOrders,
    paidOrders,
    totalCategories,
    activeCategories,
    revenueRows,
  ] = await Promise.all([
    userCollection.countDocuments({ role: "user" }),
    userCollection.countDocuments({ role: "user", isBanned: true }),
    userCollection.countDocuments({ role: "seller" }),
    userCollection.countDocuments({
      role: "seller",
      sellerStatus: "approved",
    }),
    userCollection.countDocuments({
      role: "seller",
      sellerStatus: "pending",
    }),
    listingsCollection.countDocuments(),
    listingsCollection.countDocuments({ status: "pending" }),
    ordersCollection.countDocuments(),
    ordersCollection.countDocuments({
      paymentStatus: "paid",
      status: { $nin: ["cancelled", "refunded"] },
    }),
    categoriesCollection.countDocuments(),
    categoriesCollection.countDocuments({ isActive: { $ne: false } }),
    ordersCollection
      .aggregate<{ revenue?: unknown }>([
        {
          $group: {
            _id: null,
            revenue: {
              $sum: {
                $cond: [
                  REVENUE_CONDITION,
                  { $ifNull: ["$itemPrice", 0] },
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray(),
  ]);

  const platformRevenue = Math.max(
    0,
    toNumberValue(revenueRows[0]?.revenue),
  );

  return {
    kpis: {
      totalUsers: Math.max(0, Math.trunc(totalUsers)),
      bannedUsers: Math.max(0, Math.trunc(bannedUsers)),
      totalSellers: Math.max(0, Math.trunc(totalSellers)),
      approvedSellers: Math.max(0, Math.trunc(approvedSellers)),
      pendingSellers: Math.max(0, Math.trunc(pendingSellers)),
      totalListings: Math.max(0, Math.trunc(totalListings)),
      pendingListings: Math.max(0, Math.trunc(pendingListings)),
      totalOrders: Math.max(0, Math.trunc(totalOrders)),
      paidOrders: Math.max(0, Math.trunc(paidOrders)),
      platformRevenue,
      totalCategories: Math.max(0, Math.trunc(totalCategories)),
      activeCategories: Math.max(0, Math.trunc(activeCategories)),
    },
  };
};
