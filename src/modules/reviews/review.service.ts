import type { Request } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";

import {
  listingsCollection,
  ordersCollection,
  reviewsCollection,
  userCollection,
} from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import type {
  AdminReviewItem,
  AdminReviewsResult,
  AdminReviewsSummary,
  ListingReviewItem,
  ListingReviewsResult,
  ReviewDoc,
  ReviewItem,
} from "./review.interface.js";

const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

const createReviewSchema = z.object({
  orderId: z
    .string()
    .trim()
    .regex(OBJECT_ID_REGEX, "Invalid order id."),
  rating: z.coerce
    .number({ error: "Rating must be a number." })
    .int("Rating must be a whole number.")
    .min(1, "Rating must be between 1 and 5.")
    .max(5, "Rating must be between 1 and 5."),
  comment: z
    .string()
    .trim()
    .min(3, "Please write at least 3 characters.")
    .max(1000, "Review must be at most 1000 characters."),
});

const getQueryString = (value: unknown): string => {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].trim();
  }
  return "";
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toIdString = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value && typeof value === "object" && "$oid" in value) {
    return String((value as { $oid: unknown }).$oid);
  }
  return "";
};

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
};

const toStringValue = (value: unknown): string =>
  typeof value === "string" ? value : "";

const toNumberValue = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const getImageUrl = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim() || null;
  if (value && typeof value === "object" && "url" in value) {
    const url = (value as { url?: unknown }).url;
    return typeof url === "string" && url.trim() ? url.trim() : null;
  }
  return null;
};

const clampRating = (value: unknown): number =>
  Math.min(5, Math.max(1, Math.trunc(toNumberValue(value)) || 1));

const roundRating = (value: number): number =>
  Math.round(Math.max(0, value) * 10) / 10;

interface RawReviewRow {
  _id?: unknown;
  orderId?: unknown;
  listingId?: unknown;
  listingTitle?: unknown;
  listingImage?: unknown;
  listingDocTitle?: unknown;
  listingDocImage?: unknown;
  orderDocTitle?: unknown;
  orderDocImage?: unknown;
  sellerId?: unknown;
  sellerName?: unknown;
  sellerDocName?: unknown;
  sellerDocBusinessName?: unknown;
  reviewerId?: unknown;
  reviewerName?: unknown;
  reviewerDocName?: unknown;
  reviewerDocEmail?: unknown;
  reviewerDocImage?: unknown;
  rating?: unknown;
  comment?: unknown;
  createdAt?: unknown;
}

const toReviewItem = (raw: RawReviewRow): ReviewItem => {
  const listingTitle =
    toStringValue(raw.listingDocTitle).trim() ||
    toStringValue(raw.listingTitle).trim() ||
    toStringValue(raw.orderDocTitle).trim() ||
    "Listing unavailable";

  const listingImage =
    getImageUrl(raw.listingDocImage) ??
    getImageUrl(raw.listingImage) ??
    getImageUrl(raw.orderDocImage);

  return {
    _id: toIdString(raw._id),
    orderId: toIdString(raw.orderId),
    listingId: toIdString(raw.listingId),
    listingTitle,
    listingImage,
    sellerId: toIdString(raw.sellerId),
    sellerName:
      toStringValue(raw.sellerDocName).trim() ||
      toStringValue(raw.sellerName).trim() ||
      "Seller unavailable",
    rating: clampRating(raw.rating),
    comment: toStringValue(raw.comment),
    createdAt: toIsoString(raw.createdAt),
  };
};

/**
 * Creates a review for one of the signed-in buyer's delivered orders.
 * Enforces: ownership, delivered status, and strictly one review per order.
 */
export const createReview = async (req: Request): Promise<ReviewItem> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const parsed = createReviewSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new AppError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid review data.",
    );
  }

  const { orderId, rating, comment } = parsed.data;
  const reviewerId = new ObjectId(req.user.id);
  const orderObjectId = new ObjectId(orderId);

  // Buyer ownership is part of the lookup so users can only review their own orders.
  const order = await ordersCollection.findOne({
    _id: orderObjectId,
    buyerId: reviewerId,
  });

  if (!order) {
    throw new AppError(404, "Order not found.");
  }

  if (String(order.status ?? "").toLowerCase() !== "delivered") {
    throw new AppError(
      409,
      "You can review an order only after it has been delivered.",
    );
  }

  const existing = await reviewsCollection.findOne({ orderId: orderObjectId });
  if (existing) {
    throw new AppError(409, "You have already reviewed this order.");
  }

  const sellerId =
    order.sellerId instanceof ObjectId
      ? order.sellerId
      : new ObjectId(String(order.sellerId));
  const listingId =
    order.listingId instanceof ObjectId
      ? order.listingId
      : new ObjectId(String(order.listingId));

  const now = new Date();
  const doc: ReviewDoc = {
    orderId: orderObjectId,
    reviewerId,
    sellerId,
    listingId,
    rating,
    comment,
    createdAt: now,
  };

  let insertedId: ObjectId;
  try {
    const result = await reviewsCollection.insertOne({ ...doc });
    insertedId = result.insertedId;
  } catch (err) {
    // Unique index on orderId guards against concurrent duplicate reviews.
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: unknown }).code === 11000
    ) {
      throw new AppError(409, "You have already reviewed this order.");
    }
    throw err;
  }

  const [listingDoc, sellerDoc] = await Promise.all([
    listingsCollection.findOne(
      { _id: listingId },
      { projection: { title: 1, images: 1 } },
    ),
    userCollection.findOne(
      { _id: sellerId },
      { projection: { name: 1, businessName: 1 } },
    ),
  ]);

  return {
    _id: String(insertedId),
    orderId,
    listingId: String(listingId),
    listingTitle:
      (typeof listingDoc?.title === "string" && listingDoc.title.trim()) ||
      (typeof order.listingTitle === "string" && order.listingTitle.trim()) ||
      "Listing unavailable",
    listingImage:
      getImageUrl(
        Array.isArray(listingDoc?.images) ? listingDoc.images[0] : null,
      ) ?? getImageUrl(order.listingImage),
    sellerId: String(sellerId),
    sellerName:
      (typeof sellerDoc?.name === "string" && sellerDoc.name.trim()) ||
      "Seller unavailable",
    rating,
    comment,
    createdAt: now.toISOString(),
  };
};

/** Reviews written by the signed-in user, newest first. */
export const getMyReviews = async (
  req: Request,
): Promise<{ reviews: ReviewItem[]; total: number }> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const reviewerId = new ObjectId(req.user.id);

  const rows = await reviewsCollection
    .aggregate([
      { $match: { reviewerId } },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: listingsCollection.collectionName,
          localField: "listingId",
          foreignField: "_id",
          as: "listingDoc",
        },
      },
      { $unwind: { path: "$listingDoc", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: ordersCollection.collectionName,
          localField: "orderId",
          foreignField: "_id",
          as: "orderDoc",
        },
      },
      { $unwind: { path: "$orderDoc", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: userCollection.collectionName,
          localField: "sellerId",
          foreignField: "_id",
          as: "sellerDoc",
        },
      },
      { $unwind: { path: "$sellerDoc", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          orderId: 1,
          listingId: 1,
          listingImage: 1,
          listingDocTitle: "$listingDoc.title",
          listingDocImage: { $arrayElemAt: ["$listingDoc.images", 0] },
          orderDocTitle: "$orderDoc.listingTitle",
          orderDocImage: "$orderDoc.listingImage",
          sellerId: 1,
          sellerName: 1,
          sellerDocName: "$sellerDoc.name",
          rating: 1,
          comment: 1,
          createdAt: 1,
        },
      },
    ])
    .toArray();

  const reviews = (rows as RawReviewRow[]).map(toReviewItem);
  return { reviews, total: reviews.length };
};

/** Public reviews for a listing with the aggregated average rating. */
export const getListingReviews = async (
  req: Request,
): Promise<ListingReviewsResult> => {
  const listingId = String(req.params.listingId ?? "").trim();

  if (!OBJECT_ID_REGEX.test(listingId)) {
    throw new AppError(400, "Invalid listing id.");
  }

  const listingObjectId = new ObjectId(listingId);

  const [rows, statsRows] = await Promise.all([
    reviewsCollection
      .aggregate([
        { $match: { listingId: listingObjectId } },
        { $sort: { createdAt: -1 } },
        { $limit: 20 },
        {
          $lookup: {
            from: userCollection.collectionName,
            localField: "reviewerId",
            foreignField: "_id",
            as: "reviewerDoc",
          },
        },
        { $unwind: { path: "$reviewerDoc", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            rating: 1,
            comment: 1,
            createdAt: 1,
            reviewerDocName: "$reviewerDoc.name",
            reviewerDocImage: "$reviewerDoc.image",
          },
        },
      ])
      .toArray(),
    reviewsCollection
      .aggregate([
        { $match: { listingId: listingObjectId } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            averageRating: { $avg: "$rating" },
          },
        },
      ])
      .toArray(),
  ]);

  const reviews: ListingReviewItem[] = (
    rows as Array<
      RawReviewRow & { reviewerDocName?: unknown; reviewerDocImage?: unknown }
    >
  ).map((raw) => ({
    _id: toIdString(raw._id),
    reviewerName:
      toStringValue(raw.reviewerDocName).trim() || "BecheDaw buyer",
    reviewerImage: getImageUrl(raw.reviewerDocImage),
    rating: clampRating(raw.rating),
    comment: toStringValue(raw.comment),
    createdAt: toIsoString(raw.createdAt),
  }));

  const stats = statsRows[0] as
    | { total?: unknown; averageRating?: unknown }
    | undefined;

  return {
    reviews,
    total: Math.max(0, Math.trunc(toNumberValue(stats?.total))),
    averageRating: roundRating(toNumberValue(stats?.averageRating)),
  };
};

interface RawAdminSummary {
  totalReviews?: unknown;
  averageRating?: unknown;
  rating1?: unknown;
  rating2?: unknown;
  rating3?: unknown;
  rating4?: unknown;
  rating5?: unknown;
}

const EMPTY_ADMIN_SUMMARY: AdminReviewsSummary = {
  totalReviews: 0,
  averageRating: 0,
  rating1: 0,
  rating2: 0,
  rating3: 0,
  rating4: 0,
  rating5: 0,
};

const toNonNegativeInt = (value: unknown): number =>
  Math.max(0, Math.trunc(toNumberValue(value)));

/**
 * Admin moderation list. Supports `?q=` (reviewer, seller, listing, comment),
 * `?rating=` (1-5), `?page=` and `?limit=`. Summary stats stay global.
 */
export const getAdminReviews = async (
  req: Request,
): Promise<AdminReviewsResult> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "admin") {
    throw new AppError(403, "Only admins can view reviews.");
  }

  const q = getQueryString(req.query.q).slice(0, 100);
  const rawRating = Number(getQueryString(req.query.rating));
  const rating =
    Number.isInteger(rawRating) && rawRating >= 1 && rawRating <= 5
      ? rawRating
      : null;

  const rawPage = Number(getQueryString(req.query.page));
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const rawLimit = Number(getQueryString(req.query.limit));
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(50, Math.floor(rawLimit))
      : 10;

  const filterStages: Document[] = [];
  if (rating !== null) {
    filterStages.push({ $match: { rating } });
  }
  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    filterStages.push({
      $match: {
        $or: [
          { comment: regex },
          { "reviewerDoc.name": regex },
          { "reviewerDoc.email": regex },
          { "sellerDoc.name": regex },
          { "sellerDoc.businessName": regex },
          { "listingDoc.title": regex },
          { listingTitle: regex },
        ],
      },
    });
  }

  const pipeline: Document[] = [
    {
      $lookup: {
        from: listingsCollection.collectionName,
        localField: "listingId",
        foreignField: "_id",
        as: "listingDoc",
      },
    },
    { $unwind: { path: "$listingDoc", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCollection.collectionName,
        localField: "reviewerId",
        foreignField: "_id",
        as: "reviewerDoc",
      },
    },
    { $unwind: { path: "$reviewerDoc", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCollection.collectionName,
        localField: "sellerId",
        foreignField: "_id",
        as: "sellerDoc",
      },
    },
    { $unwind: { path: "$sellerDoc", preserveNullAndEmptyArrays: true } },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalReviews: { $sum: 1 },
              averageRating: { $avg: "$rating" },
              rating1: {
                $sum: { $cond: [{ $eq: ["$rating", 1] }, 1, 0] },
              },
              rating2: {
                $sum: { $cond: [{ $eq: ["$rating", 2] }, 1, 0] },
              },
              rating3: {
                $sum: { $cond: [{ $eq: ["$rating", 3] }, 1, 0] },
              },
              rating4: {
                $sum: { $cond: [{ $eq: ["$rating", 4] }, 1, 0] },
              },
              rating5: {
                $sum: { $cond: [{ $eq: ["$rating", 5] }, 1, 0] },
              },
            },
          },
        ],
        meta: [...filterStages, { $count: "total" }],
        reviews: [
          ...filterStages,
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              orderId: 1,
              listingId: 1,
              listingImage: 1,
              listingTitle: 1,
              listingDocTitle: "$listingDoc.title",
              listingDocImage: { $arrayElemAt: ["$listingDoc.images", 0] },
              sellerId: 1,
              sellerName: 1,
              sellerDocName: "$sellerDoc.name",
              sellerDocBusinessName: "$sellerDoc.businessName",
              reviewerId: 1,
              reviewerName: 1,
              reviewerDocName: "$reviewerDoc.name",
              reviewerDocEmail: "$reviewerDoc.email",
              rating: 1,
              comment: 1,
              createdAt: 1,
            },
          },
        ],
      },
    },
  ];

  const rows = await reviewsCollection.aggregate(pipeline).toArray();
  const facet = (rows[0] ?? {}) as {
    reviews?: RawReviewRow[];
    meta?: { total?: number }[];
    summary?: RawAdminSummary[];
  };

  const rawSummary = facet.summary?.[0];
  const summary: AdminReviewsSummary = rawSummary
    ? {
        totalReviews: toNonNegativeInt(rawSummary.totalReviews),
        averageRating: roundRating(toNumberValue(rawSummary.averageRating)),
        rating1: toNonNegativeInt(rawSummary.rating1),
        rating2: toNonNegativeInt(rawSummary.rating2),
        rating3: toNonNegativeInt(rawSummary.rating3),
        rating4: toNonNegativeInt(rawSummary.rating4),
        rating5: toNonNegativeInt(rawSummary.rating5),
      }
    : { ...EMPTY_ADMIN_SUMMARY };

  const reviews: AdminReviewItem[] = (facet.reviews ?? []).map((raw) => ({
    ...toReviewItem(raw),
    reviewerId: toIdString(raw.reviewerId),
    reviewerName:
      toStringValue(raw.reviewerDocName).trim() ||
      toStringValue(raw.reviewerName).trim() ||
      "Buyer unavailable",
    reviewerEmail: toStringValue(raw.reviewerDocEmail).trim(),
    sellerBusinessName: toStringValue(raw.sellerDocBusinessName).trim(),
  }));

  const total = Number(facet.meta?.[0]?.total ?? 0) || 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return { reviews, summary, total, page, limit, totalPages };
};

/** Admin-only: removes an abusive or invalid review. */
export const deleteReview = async (
  req: Request,
): Promise<{ reviewId: string }> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "admin") {
    throw new AppError(403, "Only admins can delete reviews.");
  }

  const id = String(req.params.id ?? "").trim();
  if (!OBJECT_ID_REGEX.test(id)) {
    throw new AppError(400, "Invalid review id.");
  }

  const result = await reviewsCollection.deleteOne({ _id: new ObjectId(id) });
  if (result.deletedCount === 0) {
    throw new AppError(404, "Review not found.");
  }

  return { reviewId: id };
};
