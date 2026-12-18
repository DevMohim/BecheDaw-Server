import { ObjectId } from "mongodb";
import { listingsCollection, ordersCollection, userCollection, } from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import { ORDER_PAYMENT_STATUSES, ORDER_STATUSES, } from "../order/order.interface.js";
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
const toStringValue = (value) => typeof value === "string" ? value : "";
const toIdString = (value) => {
    if (typeof value === "string")
        return value;
    if (value instanceof ObjectId)
        return value.toHexString();
    if (value && typeof value === "object" && "$oid" in value) {
        return String(value.$oid);
    }
    return "";
};
const toNumberValue = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};
const toIsoString = (value) => {
    if (value instanceof Date)
        return value.toISOString();
    if (typeof value === "string")
        return value;
    return "";
};
const getImageUrl = (value) => {
    if (typeof value === "string")
        return value.trim() || null;
    if (value && typeof value === "object" && "url" in value) {
        const url = value.url;
        return typeof url === "string" && url.trim() ? url.trim() : null;
    }
    return null;
};
const startOfUtcDay = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const startOfUtcMonth = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
function buildDailyBuckets(now) {
    const todayStart = startOfUtcDay(now);
    const buckets = [];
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
function buildMonthlyBuckets(now) {
    const currentMonthStart = startOfUtcMonth(now);
    const buckets = [];
    for (let offset = 5; offset >= 0; offset -= 1) {
        const month = new Date(Date.UTC(currentMonthStart.getUTCFullYear(), currentMonthStart.getUTCMonth() - offset, 1));
        buckets.push({
            key: `${month.getUTCFullYear()}-${String(month.getUTCMonth() + 1).padStart(2, "0")}`,
            label: `${MONTH_NAMES[month.getUTCMonth()]} ${month.getUTCFullYear()}`,
        });
    }
    return {
        buckets,
        start: new Date(Date.UTC(currentMonthStart.getUTCFullYear(), currentMonthStart.getUTCMonth() - 5, 1)),
        end: new Date(Date.UTC(currentMonthStart.getUTCFullYear(), currentMonthStart.getUTCMonth() + 1, 1)),
    };
}
async function getChartBuckets(sellerId, buckets, start, end, dateFormat) {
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
                            { $ifNull: ["$totalAmount", 0] },
                            0,
                        ],
                    },
                },
                orders: { $sum: 1 },
            },
        },
        { $sort: { _id: 1 } },
    ])
        .toArray());
    const byKey = new Map();
    for (const row of rows) {
        const key = toStringValue(row._id);
        if (!key)
            continue;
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
function toRecentOrder(raw) {
    const listingTitle = toStringValue(raw.listingDocTitle).trim() ||
        toStringValue(raw.listingTitle).trim() ||
        "Listing unavailable";
    const listingImage = getImageUrl(raw.listingDocImage) ?? getImageUrl(raw.listingImage);
    const buyerName = toStringValue(raw.buyerDocName).trim() ||
        toStringValue(raw.buyerName).trim() ||
        "Buyer unavailable";
    const rawStatus = toStringValue(raw.status);
    const status = ORDER_STATUSES.includes(rawStatus)
        ? rawStatus
        : "pending";
    const rawPaymentStatus = toStringValue(raw.paymentStatus);
    const paymentStatus = ORDER_PAYMENT_STATUSES.includes(rawPaymentStatus)
        ? rawPaymentStatus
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
function toTopListing(raw) {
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
export const getSellerOverview = async (req) => {
    if (!req.user) {
        throw new AppError(401, "Unauthorized. Please sign in.");
    }
    if (req.user.role !== "seller") {
        throw new AppError(403, "Only sellers can view their dashboard overview.");
    }
    if (req.user.sellerStatus !== "approved") {
        throw new AppError(403, "Your seller account must be approved to view this dashboard.");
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
                                        { $ifNull: ["$totalAmount", 0] },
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
    const orderFacet = (orderFacetRow ?? {});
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
    const listingFacet = (listingFacetRow[0] ?? {});
    const dailyBuckets = buildDailyBuckets(now);
    const monthlyBuckets = buildMonthlyBuckets(now);
    const [daily, monthly] = await Promise.all([
        getChartBuckets(sellerId, dailyBuckets.buckets, dailyBuckets.start, dailyBuckets.end, "%Y-%m-%d"),
        getChartBuckets(sellerId, monthlyBuckets.buckets, monthlyBuckets.start, monthlyBuckets.end, "%Y-%m"),
    ]);
    const rawSummary = orderFacet.summary?.[0];
    const kpis = {
        totalRevenue: Math.max(0, toNumberValue(rawSummary?.totalRevenue)),
        activeListings: Math.max(0, Math.trunc(toNumberValue(listingFacet.activeCount?.[0]?.count))),
        pendingOrders: Math.max(0, Math.trunc(toNumberValue(rawSummary?.pendingOrders))),
        totalSales: Math.max(0, Math.trunc(toNumberValue(rawSummary?.totalSales))),
    };
    return {
        kpis,
        salesChart: { daily, monthly },
        recentOrders: (orderFacet.recent ?? []).map(toRecentOrder),
        topListings: (listingFacet.top ?? []).map(toTopListing),
    };
};
