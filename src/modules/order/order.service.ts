import type { Request } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";

import {
  categoriesCollection,
  listingsCollection,
  ordersCollection,
  paymentsCollection,
  reviewsCollection,
  userCollection,
} from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import { refundOrderPayment } from "../payment/payment.service.js";
import {
  BUYER_ORDER_TRANSITIONS,
  DELIVERY_FEE,
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  SELLER_ORDER_TRANSITIONS,
  type OrderDoc,
  type OrderPaymentStatus,
  type OrderStatus,
} from "./order.interface.js";

const PUBLIC_LISTING_STATUSES = ["approved", "active"] as const;

/**
 * How long a buyer's checkout may hold a listing before another buyer is
 * allowed to take over the reservation (abandoned checkouts must not lock an
 * item forever).
 */
const RESERVATION_TTL_MS = 30 * 60 * 1000;

const createOrderSchema = z.object({
  listingId: z
    .string()
    .trim()
    .regex(/^[a-f\d]{24}$/i, "Invalid listing id."),
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(80, "Full name must be at most 80 characters."),
  phone: z
    .string()
    .trim()
    .regex(
      /^(?:\+?880[\s-]?|0)1[3-9]\d(?:[\s-]?\d){7}$/,
      "Enter a valid Bangladeshi mobile number (e.g. 01712345678).",
    ),
  shippingAddress: z
    .string()
    .trim()
    .min(10, "Please enter your full shipping address.")
    .max(300, "Address must be at most 300 characters."),
  deliveryNote: z
    .string()
    .trim()
    .max(250, "Delivery note must be at most 250 characters.")
    .optional()
    .default(""),
});

interface ListingForOrder {
  _id: ObjectId;
  title?: string;
  images?: unknown;
  price?: number | string;
  sellerId?: ObjectId | string;
  status?: string;
  reservedOrderId?: ObjectId | string | null;
  reservedAt?: Date | string | null;
}

export interface CreatedOrder {
  orderId: string;
  listingId: string;
  title: string;
  itemPrice: number;
  deliveryFee: number;
  totalAmount: number;
}

const getFirstImage = (images: unknown): string | null => {
  if (!Array.isArray(images) || images.length === 0) return null;
  const first = images[0];
  if (typeof first === "string") return first;
  if (first && typeof first === "object" && "url" in first) {
    const url = (first as { url?: unknown }).url;
    return typeof url === "string" ? url : null;
  }
  return null;
};

/**
 * Creates a pending/unpaid order for the signed-in buyer.
 * Price and seller always come from the listing document; the client payload
 * only supplies the listing id and shipping details.
 */
export const createOrder = async (req: Request): Promise<CreatedOrder> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const parsed = createOrderSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new AppError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid checkout details.",
    );
  }

  const { listingId, fullName, phone, shippingAddress, deliveryNote } =
    parsed.data;

  const buyerId = new ObjectId(req.user.id);
  const listingObjectId = new ObjectId(listingId);

  const listing = (await listingsCollection.findOne({
    _id: listingObjectId,
  })) as ListingForOrder | null;

  if (!listing) {
    throw new AppError(404, "Listing not found.");
  }

  if (
    !PUBLIC_LISTING_STATUSES.includes(
      listing.status as (typeof PUBLIC_LISTING_STATUSES)[number],
    )
  ) {
    throw new AppError(409, "This listing is no longer available.");
  }

  if (!listing.sellerId) {
    throw new AppError(409, "This listing cannot be purchased right now.");
  }

  const sellerId =
    listing.sellerId instanceof ObjectId
      ? listing.sellerId
      : new ObjectId(String(listing.sellerId));

  if (sellerId.equals(buyerId)) {
    throw new AppError(400, "You cannot buy your own listing.");
  }

  const itemPrice = Number(listing.price);
  if (!Number.isFinite(itemPrice) || itemPrice < 0) {
    throw new AppError(409, "This listing has an invalid price.");
  }

  const deliveryFee = DELIVERY_FEE;
  const totalAmount = itemPrice + deliveryFee;
  if (totalAmount <= 0) {
    throw new AppError(409, "This listing cannot be purchased right now.");
  }

  const title = listing.title?.trim() || "Marketplace item";
  const now = new Date();

  // Reuse the buyer's existing unpaid order for this listing so retries after
  // a cancelled/failed payment attempt don't create duplicate orders.
  const existingOrder = (await ordersCollection.findOne({
    buyerId,
    listingId: listingObjectId,
    status: "pending",
    paymentStatus: "unpaid",
  })) as OrderDoc | null;

  const existingOrderId = existingOrder?._id ? String(existingOrder._id) : "";

  // Only one buyer may hold a listing at a time. A reservation held by another
  // order is honoured until it goes stale (reserving order gone/cancelled/paid
  // or the reservation window elapsed). Without this, two buyers could both
  // create orders and both pay for the same listing.
  const reservedById = listing.reservedOrderId
    ? String(listing.reservedOrderId)
    : "";

  if (reservedById && reservedById !== existingOrderId) {
    const reservedOrder = ObjectId.isValid(reservedById)
      ? ((await ordersCollection.findOne({
          _id: new ObjectId(reservedById),
        })) as OrderDoc | null)
      : null;

    const rawReservedAt = listing.reservedAt;
    const reservedAt =
      rawReservedAt instanceof Date
        ? rawReservedAt
        : typeof rawReservedAt === "string"
          ? new Date(rawReservedAt)
          : null;
    const reservationExpired =
      !reservedAt ||
      Number.isNaN(reservedAt.getTime()) ||
      now.getTime() - reservedAt.getTime() > RESERVATION_TTL_MS;
    const reservationStale =
      !reservedOrder ||
      reservedOrder.status !== "pending" ||
      reservedOrder.paymentStatus !== "unpaid" ||
      reservationExpired;

    if (!reservationStale) {
      throw new AppError(
        409,
        "This item is reserved by another buyer who is checking out. Please try again shortly.",
      );
    }

    // Release only the stale holder (conditional so a fresh reservation made
    // by another request is never cleared).
    await listingsCollection.updateOne(
      { _id: listingObjectId, reservedOrderId: listing.reservedOrderId },
      { $unset: { reservedOrderId: "", reservedAt: "" } },
    );
  }

  if (existingOrder?._id) {
    const claimed = await listingsCollection.findOneAndUpdate(
      {
        _id: listingObjectId,
        status: { $in: [...PUBLIC_LISTING_STATUSES] },
        $or: [
          { reservedOrderId: existingOrder._id },
          { reservedOrderId: { $exists: false } },
          { reservedOrderId: null },
        ],
      },
      { $set: { reservedOrderId: existingOrder._id, reservedAt: now } },
      { returnDocument: "after" },
    );

    if (!claimed) {
      throw new AppError(409, "This listing is no longer available.");
    }

    await ordersCollection.updateOne(
      { _id: existingOrder._id, status: "pending", paymentStatus: "unpaid" },
      {
        $set: {
          listingTitle: title,
          listingImage: getFirstImage(listing.images),
          buyerName: fullName,
          buyerPhone: phone,
          shippingAddress,
          deliveryNote,
          itemPrice,
          deliveryFee,
          totalAmount,
          updatedAt: now,
        },
      },
    );

    return {
      orderId: String(existingOrder._id),
      listingId,
      title,
      itemPrice,
      deliveryFee,
      totalAmount,
    };
  }

  const orderObjectId = new ObjectId();

  // Atomically reserve the listing before creating the order.
  const claimed = await listingsCollection.findOneAndUpdate(
    {
      _id: listingObjectId,
      status: { $in: [...PUBLIC_LISTING_STATUSES] },
      $or: [
        { reservedOrderId: { $exists: false } },
        { reservedOrderId: null },
      ],
    },
    { $set: { reservedOrderId: orderObjectId, reservedAt: now } },
    { returnDocument: "after" },
  );

  if (!claimed) {
    throw new AppError(
      409,
      "This item is reserved by another buyer who is checking out. Please try again shortly.",
    );
  }

  const orderDoc: OrderDoc = {
    _id: orderObjectId,
    buyerId,
    sellerId,
    listingId: listingObjectId,
    listingTitle: title,
    listingImage: getFirstImage(listing.images),
    buyerName: fullName,
    buyerPhone: phone,
    shippingAddress,
    deliveryNote,
    itemPrice,
    deliveryFee,
    totalAmount,
    status: "pending",
    paymentStatus: "unpaid",
    createdAt: now,
    updatedAt: now,
  };

  try {
    await ordersCollection.insertOne({ ...orderDoc });
  } catch (error) {
    // Never leave the listing locked if the order insert failed.
    await listingsCollection.updateOne(
      { _id: listingObjectId, reservedOrderId: orderObjectId },
      { $unset: { reservedOrderId: "", reservedAt: "" } },
    );
    throw error;
  }

  return {
    orderId: String(orderObjectId),
    listingId,
    title,
    itemPrice,
    deliveryFee,
    totalAmount,
  };
};

export interface MyOrderItem {
  orderId: string;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  condition: string | null;
  sellerId: string;
  sellerName: string;
  itemPrice: number;
  deliveryFee: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  buyerName: string;
  buyerPhone: string;
  shippingAddress: string;
  deliveryNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface MyOrdersResult {
  orders: MyOrderItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface RawMyOrder {
  _id?: unknown;
  listingId?: unknown;
  listingTitle?: unknown;
  listingImage?: unknown;
  listingDocTitle?: unknown;
  listingDocImage?: unknown;
  condition?: unknown;
  sellerId?: unknown;
  sellerName?: unknown;
  itemPrice?: unknown;
  deliveryFee?: unknown;
  totalAmount?: unknown;
  status?: unknown;
  paymentStatus?: unknown;
  buyerName?: unknown;
  buyerPhone?: unknown;
  shippingAddress?: unknown;
  deliveryNote?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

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

const toMyOrder = (raw: RawMyOrder): MyOrderItem => {
  const listingTitle =
    toStringValue(raw.listingTitle).trim() ||
    toStringValue(raw.listingDocTitle).trim() ||
    "Listing unavailable";

  const listingImage =
    getImageUrl(raw.listingDocImage) ?? getImageUrl(raw.listingImage);

  const condition = toStringValue(raw.condition).trim() || null;

  const sellerName =
    toStringValue(raw.sellerName).trim() || "Seller unavailable";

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
    condition,
    sellerId: toIdString(raw.sellerId),
    sellerName,
    itemPrice: toNumberValue(raw.itemPrice),
    deliveryFee: toNumberValue(raw.deliveryFee),
    totalAmount: toNumberValue(raw.totalAmount),
    status,
    paymentStatus,
    buyerName: toStringValue(raw.buyerName),
    buyerPhone: toStringValue(raw.buyerPhone),
    shippingAddress: toStringValue(raw.shippingAddress),
    deliveryNote: toStringValue(raw.deliveryNote),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
};

/**
 * Lists the signed-in buyer's orders, newest first.
 * Supports `?status=`, `?q=` (order id, listing title, seller name),
 * `?page=` and `?limit=`. All filtering and pagination happen in MongoDB.
 */
export const getMyOrders = async (req: Request): Promise<MyOrdersResult> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const buyerId = new ObjectId(req.user.id);

  const rawStatus = getQueryString(req.query.status).toLowerCase();
  const status = (ORDER_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as OrderStatus)
    : "";

  const q = getQueryString(req.query.q).slice(0, 100);

  const rawPage = Number(getQueryString(req.query.page));
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const rawLimit = Number(getQueryString(req.query.limit));
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(50, Math.floor(rawLimit))
      : 10;

  const baseMatch: Document = { buyerId };
  if (status) baseMatch.status = status;

  const pipeline: Document[] = [
    { $match: baseMatch },
    {
      $lookup: {
        from: listingsCollection.collectionName,
        localField: "listingId",
        foreignField: "_id",
        as: "listing",
      },
    },
    { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCollection.collectionName,
        localField: "sellerId",
        foreignField: "_id",
        as: "seller",
      },
    },
    { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  ];

  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    const searchConditions: Document[] = [
      { listingTitle: regex },
      { "listing.title": regex },
      { "seller.name": regex },
    ];

    if (/^[a-f\d]{24}$/i.test(q)) {
      searchConditions.push({ _id: new ObjectId(q) });
    }

    pipeline.push({ $match: { $or: searchConditions } });
  }

  pipeline.push(
    { $sort: { createdAt: -1 } },
    {
      $facet: {
        data: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              listingId: 1,
              listingTitle: 1,
              listingImage: 1,
              listingDocTitle: "$listing.title",
              listingDocImage: { $arrayElemAt: ["$listing.images", 0] },
              condition: "$listing.condition",
              sellerId: 1,
              sellerName: "$seller.name",
              itemPrice: 1,
              deliveryFee: 1,
              totalAmount: 1,
              status: 1,
              paymentStatus: 1,
              buyerName: 1,
              buyerPhone: 1,
              shippingAddress: 1,
              deliveryNote: 1,
              createdAt: 1,
              updatedAt: 1,
            },
          },
        ],
        meta: [{ $count: "total" }],
      },
    },
  );

  const rows = await ordersCollection.aggregate(pipeline).toArray();
  const facet = (rows[0] ?? {}) as {
    data?: RawMyOrder[];
    meta?: { total?: number }[];
  };

  const orders = (facet.data ?? []).map(toMyOrder);
  const total = Number(facet.meta?.[0]?.total ?? 0) || 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return { orders, total, page, limit, totalPages };
};

export interface OrderDetailPayment {
  transactionId: string;
  method: string;
  status: string;
  amount: number;
  paidAt: string;
  createdAt: string;
}

export interface OrderDetailReview {
  _id: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface OrderDetail {
  orderId: string;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  condition: string | null;
  categoryName: string;
  buyerId: string;
  sellerId: string;
  sellerName: string;
  sellerBusinessName: string;
  itemPrice: number;
  deliveryFee: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  buyerName: string;
  buyerPhone: string;
  shippingAddress: string;
  deliveryNote: string;
  payment: OrderDetailPayment | null;
  review: OrderDetailReview | null;
  createdAt: string;
  updatedAt: string;
}

interface RawOrderDetail {
  _id?: unknown;
  listingId?: unknown;
  listingTitle?: unknown;
  listingImage?: unknown;
  listingDocTitle?: unknown;
  listingDocImage?: unknown;
  condition?: unknown;
  categoryName?: unknown;
  sellerId?: unknown;
  sellerDocName?: unknown;
  sellerDocBusinessName?: unknown;
  sellerName?: unknown;
  itemPrice?: unknown;
  deliveryFee?: unknown;
  totalAmount?: unknown;
  status?: unknown;
  paymentStatus?: unknown;
  buyerName?: unknown;
  buyerPhone?: unknown;
  shippingAddress?: unknown;
  deliveryNote?: unknown;
  paymentDoc?: {
    transactionId?: unknown;
    method?: unknown;
    status?: unknown;
    amount?: unknown;
    paidAt?: unknown;
    createdAt?: unknown;
  } | null;
  reviewDoc?: {
    _id?: unknown;
    rating?: unknown;
    comment?: unknown;
    createdAt?: unknown;
  } | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/**
 * Returns a single order with listing, seller, latest payment and review
 * details. Only the buyer, the seller on the order, or an admin may view it.
 */
export const getOrderById = async (req: Request): Promise<OrderDetail> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const idResult = orderIdParamSchema.safeParse(String(req.params.id ?? ""));
  if (!idResult.success) {
    throw new AppError(
      400,
      idResult.error.issues[0]?.message ?? "Invalid order id.",
    );
  }

  const orderId = new ObjectId(idResult.data);
  const userId = new ObjectId(req.user.id);

  const rows = await ordersCollection
    .aggregate([
      { $match: { _id: orderId } },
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
          localField: "sellerId",
          foreignField: "_id",
          as: "sellerDoc",
        },
      },
      { $unwind: { path: "$sellerDoc", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: paymentsCollection.collectionName,
          let: { orderId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$orderId", "$$orderId"] } } },
            { $sort: { createdAt: -1, _id: -1 } },
            { $limit: 1 },
          ],
          as: "paymentDocs",
        },
      },
      { $unwind: { path: "$paymentDocs", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: reviewsCollection.collectionName,
          localField: "_id",
          foreignField: "orderId",
          as: "reviewDocs",
        },
      },
      { $unwind: { path: "$reviewDocs", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          listingId: 1,
          listingTitle: 1,
          listingImage: 1,
          listingDocTitle: "$listingDoc.title",
          listingDocImage: { $arrayElemAt: ["$listingDoc.images", 0] },
          condition: "$listingDoc.condition",
          categoryId: "$listingDoc.categoryId",
          sellerId: 1,
          sellerDocName: "$sellerDoc.name",
          sellerDocBusinessName: "$sellerDoc.businessName",
          sellerName: 1,
          itemPrice: 1,
          deliveryFee: 1,
          totalAmount: 1,
          status: 1,
          paymentStatus: 1,
          buyerId: 1,
          buyerName: 1,
          buyerPhone: 1,
          shippingAddress: 1,
          deliveryNote: 1,
          paymentDoc: "$paymentDocs",
          reviewDoc: "$reviewDocs",
          createdAt: 1,
          updatedAt: 1,
        },
      },
    ])
    .toArray();

  const raw = rows[0] as (RawOrderDetail & { buyerId?: unknown; categoryId?: unknown }) | undefined;

  if (!raw) {
    throw new AppError(404, "Order not found.");
  }

  const isAdmin = req.user.role === "admin";
  const isBuyer = toIdString(raw.buyerId) === String(userId);
  const isSeller = toIdString(raw.sellerId) === String(userId);

  // Ownership check: never reveal another user's order to a non-owner.
  if (!isAdmin && !isBuyer && !isSeller) {
    throw new AppError(404, "Order not found.");
  }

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

  const categoryId = toIdString((raw as { categoryId?: unknown }).categoryId);
  const categoryDoc =
    categoryId && ObjectId.isValid(categoryId)
      ? await categoriesCollection.findOne(
          { _id: new ObjectId(categoryId) },
          { projection: { name: 1 } },
        )
      : null;

  const rawPayment = raw.paymentDoc;
  const hasPaymentRecord =
    Boolean(rawPayment) &&
    (Boolean(toStringValue(rawPayment?.transactionId).trim()) ||
      Boolean(toStringValue(rawPayment?.status).trim()));

  const payment: OrderDetailPayment | null = hasPaymentRecord
    ? {
        transactionId: toStringValue(rawPayment?.transactionId),
        method: toStringValue(rawPayment?.method),
        status: toStringValue(rawPayment?.status),
        amount: toNumberValue(rawPayment?.amount),
        paidAt: toIsoString(rawPayment?.paidAt),
        createdAt: toIsoString(rawPayment?.createdAt),
      }
    : null;

  const rawReview = raw.reviewDoc;
  const review: OrderDetailReview | null = rawReview?._id
    ? {
        _id: toIdString(rawReview._id),
        rating: Math.min(5, Math.max(1, Math.trunc(toNumberValue(rawReview.rating)))),
        comment: toStringValue(rawReview.comment),
        createdAt: toIsoString(rawReview.createdAt),
      }
    : null;

  const listingTitle =
    toStringValue(raw.listingDocTitle).trim() ||
    toStringValue(raw.listingTitle).trim() ||
    "Listing unavailable";

  return {
    orderId: toIdString(raw._id),
    listingId: toIdString(raw.listingId),
    listingTitle,
    listingImage:
      getImageUrl(raw.listingDocImage) ?? getImageUrl(raw.listingImage),
    condition: toStringValue(raw.condition).trim() || null,
    categoryName:
      categoryDoc && typeof categoryDoc.name === "string"
        ? categoryDoc.name
        : "Uncategorized",
    buyerId: toIdString((raw as { buyerId?: unknown }).buyerId),
    sellerId: toIdString(raw.sellerId),
    sellerName:
      toStringValue(raw.sellerDocName).trim() ||
      toStringValue(raw.sellerName).trim() ||
      "Seller unavailable",
    sellerBusinessName: toStringValue(raw.sellerDocBusinessName).trim(),
    itemPrice: toNumberValue(raw.itemPrice),
    deliveryFee: toNumberValue(raw.deliveryFee),
    totalAmount: toNumberValue(raw.totalAmount),
    status,
    paymentStatus,
    buyerName: toStringValue(raw.buyerName),
    buyerPhone: toStringValue(raw.buyerPhone),
    shippingAddress: toStringValue(raw.shippingAddress),
    deliveryNote: toStringValue(raw.deliveryNote),
    payment,
    review,
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
};

export interface SellerSaleItem {
  orderId: string;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  buyerId: string;
  buyerName: string;
  buyerPhone: string;
  shippingAddress: string;
  deliveryNote: string;
  itemPrice: number;
  deliveryFee: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SellerSalesSummary {
  totalSales: number;
  pendingOrders: number;
  completedOrders: number;
  revenue: number;
}

export interface SellerSalesResult {
  orders: SellerSaleItem[];
  summary: SellerSalesSummary;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface UpdatedOrderStatus {
  orderId: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  updatedAt: string;
}

interface RawSellerSale {
  _id?: unknown;
  listingId?: unknown;
  listingTitle?: unknown;
  listingImage?: unknown;
  listingDocTitle?: unknown;
  listingDocImage?: unknown;
  buyerId?: unknown;
  buyerDocName?: unknown;
  buyerDocPhone?: unknown;
  buyerName?: unknown;
  buyerPhone?: unknown;
  shippingAddress?: unknown;
  deliveryNote?: unknown;
  itemPrice?: unknown;
  deliveryFee?: unknown;
  totalAmount?: unknown;
  status?: unknown;
  paymentStatus?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface RawSellerSalesSummary {
  totalSales?: unknown;
  pendingOrders?: unknown;
  completedOrders?: unknown;
  revenue?: unknown;
}

const toSellerSale = (raw: RawSellerSale): SellerSaleItem => {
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

  const buyerPhone =
    toStringValue(raw.buyerDocPhone).trim() ||
    toStringValue(raw.buyerPhone).trim();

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
    buyerPhone,
    shippingAddress: toStringValue(raw.shippingAddress),
    deliveryNote: toStringValue(raw.deliveryNote),
    itemPrice: toNumberValue(raw.itemPrice),
    deliveryFee: toNumberValue(raw.deliveryFee),
    totalAmount: toNumberValue(raw.totalAmount),
    status,
    paymentStatus,
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
};

/**
 * Lists orders received by the signed-in approved seller, newest first.
 * Summary counts cover every order owned by the seller; the order list is
 * filtered by optional `?status=` and paginated with `?page=` / `?limit=`.
 */
export const getSellerSales = async (
  req: Request,
): Promise<SellerSalesResult> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "seller") {
    throw new AppError(403, "Only sellers can view their sales.");
  }

  if (req.user.sellerStatus !== "approved") {
    throw new AppError(
      403,
      "Your seller account must be approved to view your sales.",
    );
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const sellerId = new ObjectId(req.user.id);

  const rawStatus = getQueryString(req.query.status).toLowerCase();
  const status = (ORDER_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as OrderStatus)
    : "";

  const rawPage = Number(getQueryString(req.query.page));
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const rawLimit = Number(getQueryString(req.query.limit));
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(50, Math.floor(rawLimit))
      : 10;

  const filteredStages: Document[] = status ? [{ $match: { status } }] : [];

  const pipeline: Document[] = [
    { $match: { sellerId } },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalSales: { $sum: 1 },
              pendingOrders: {
                $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
              },
              completedOrders: {
                $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
              },
              revenue: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ["$paymentStatus", "paid"] },
                        {
                          $not: [
                            { $in: ["$status", ["cancelled", "refunded"]] },
                          ],
                        },
                      ],
                    },
                    { $ifNull: ["$itemPrice", 0] },
                    0,
                  ],
                },
              },
            },
          },
        ],
        meta: [...filteredStages, { $count: "total" }],
        orders: [
          ...filteredStages,
          { $sort: { createdAt: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $lookup: {
              from: listingsCollection.collectionName,
              localField: "listingId",
              foreignField: "_id",
              as: "listing",
            },
          },
          { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
          {
            $lookup: {
              from: userCollection.collectionName,
              localField: "buyerId",
              foreignField: "_id",
              as: "buyer",
            },
          },
          { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 1,
              listingId: 1,
              listingTitle: 1,
              listingImage: 1,
              listingDocTitle: "$listing.title",
              listingDocImage: { $arrayElemAt: ["$listing.images", 0] },
              buyerId: 1,
              buyerDocName: "$buyer.name",
              buyerDocPhone: "$buyer.phone",
              buyerName: 1,
              buyerPhone: 1,
              shippingAddress: 1,
              deliveryNote: 1,
              itemPrice: 1,
              deliveryFee: 1,
              totalAmount: 1,
              status: 1,
              paymentStatus: 1,
              createdAt: 1,
              updatedAt: 1,
            },
          },
        ],
      },
    },
  ];

  const rows = await ordersCollection.aggregate(pipeline).toArray();
  const facet = (rows[0] ?? {}) as {
    orders?: RawSellerSale[];
    meta?: { total?: number }[];
    summary?: RawSellerSalesSummary[];
  };

  const rawSummary = facet.summary?.[0];
  const summary: SellerSalesSummary = {
    totalSales: Math.max(0, Math.trunc(toNumberValue(rawSummary?.totalSales))),
    pendingOrders: Math.max(
      0,
      Math.trunc(toNumberValue(rawSummary?.pendingOrders)),
    ),
    completedOrders: Math.max(
      0,
      Math.trunc(toNumberValue(rawSummary?.completedOrders)),
    ),
    revenue: Math.max(0, toNumberValue(rawSummary?.revenue)),
  };

  const orders = (facet.orders ?? []).map(toSellerSale);
  const total = Number(facet.meta?.[0]?.total ?? 0) || 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return { orders, summary, total, page, limit, totalPages };
};

const ORDER_ID_REGEX = /^[a-f\d]{24}$/i;

const orderIdParamSchema = z
  .string()
  .trim()
  .regex(ORDER_ID_REGEX, "Invalid order id.");

const updateOrderStatusSchema = z.object({
  status: z.enum(["confirmed", "cancelled", "shipped"]),
});

/**
 * Lets an approved seller advance their own order through the allowed
 * transitions. Ownership and current status are part of the atomic update
 * filter so concurrent requests cannot apply conflicting transitions.
 */
export const updateOrderStatus = async (
  req: Request,
): Promise<UpdatedOrderStatus> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "seller") {
    throw new AppError(403, "Only sellers can update order status.");
  }

  if (req.user.sellerStatus !== "approved") {
    throw new AppError(
      403,
      "Your seller account must be approved to update order status.",
    );
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const idResult = orderIdParamSchema.safeParse(String(req.params.id ?? ""));
  if (!idResult.success) {
    throw new AppError(
      400,
      idResult.error.issues[0]?.message ?? "Invalid order id.",
    );
  }

  const bodyResult = updateOrderStatusSchema.safeParse(req.body ?? {});
  if (!bodyResult.success) {
    throw new AppError(
      400,
      "Invalid order status. Allowed statuses are confirmed, cancelled and shipped.",
    );
  }

  const sellerId = new ObjectId(req.user.id);
  const orderId = new ObjectId(idResult.data);
  const nextStatus: OrderStatus = bodyResult.data.status;

  const order = await ordersCollection.findOne({
    _id: orderId,
    sellerId,
  });

  if (!order) {
    throw new AppError(404, "Order not found.");
  }

  const currentStatus = String(order.status ?? "").toLowerCase() as OrderStatus;
  const allowedNext = SELLER_ORDER_TRANSITIONS[currentStatus] ?? [];

  if (!allowedNext.includes(nextStatus)) {
    throw new AppError(
      409,
      `Cannot change order status from "${currentStatus || "unknown"}" to "${nextStatus}".`,
    );
  }

  const buyerObjectId =
    order.buyerId instanceof ObjectId
      ? order.buyerId
      : new ObjectId(String(order.buyerId ?? ""));

  const rawCurrentPaymentStatus = String(order.paymentStatus ?? "").toLowerCase();
  const currentPaymentStatus: OrderPaymentStatus = (
    ORDER_PAYMENT_STATUSES as readonly string[]
  ).includes(rawCurrentPaymentStatus)
    ? (rawCurrentPaymentStatus as OrderPaymentStatus)
    : "unpaid";

  // Unpaid orders can be cancelled, but never confirmed or shipped: the buyer
  // still has to pay, and `/payments/init` only accepts `pending` orders.
  if (
    (nextStatus === "confirmed" || nextStatus === "shipped") &&
    currentPaymentStatus !== "paid"
  ) {
    throw new AppError(
      409,
      "This order has not been paid yet. Only paid orders can be confirmed or shipped.",
    );
  }

  const now = new Date();

  // Cancelling a paid order must refund the buyer and put the listing back on
  // sale; otherwise the buyer loses their money and the item stays `sold`.
  if (nextStatus === "cancelled") {
    const wasPaid = currentPaymentStatus === "paid";

    if (wasPaid) {
      const refund = await refundOrderPayment(orderId, buyerObjectId);
      if (!refund.refunded) {
        throw new AppError(
          409,
          "This paid order has no refundable payment on record. Please contact support.",
        );
      }
    }

    const updated = await ordersCollection.findOneAndUpdate(
      {
        _id: orderId,
        sellerId,
        status: currentStatus,
      },
      {
        $set: {
          status: "cancelled",
          ...(wasPaid ? { paymentStatus: "refunded" as const } : {}),
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );

    if (!updated) {
      throw new AppError(
        409,
        "Order was updated by another request. Please refresh and try again.",
      );
    }

    if (order.listingId) {
      if (wasPaid) {
        await listingsCollection.updateOne(
          { _id: order.listingId, soldOrderId: orderId },
          {
            $set: { status: "approved", updatedAt: now },
            $unset: { soldOrderId: "", soldAt: "" },
          },
        );
      } else {
        await listingsCollection.updateOne(
          { _id: order.listingId, reservedOrderId: orderId },
          {
            $unset: { reservedOrderId: "", reservedAt: "" },
            $set: { updatedAt: now },
          },
        );
      }
    }

    const rawPaymentStatus = String(updated.paymentStatus ?? "").toLowerCase();
    const paymentStatus: OrderPaymentStatus = (
      ORDER_PAYMENT_STATUSES as readonly string[]
    ).includes(rawPaymentStatus)
      ? (rawPaymentStatus as OrderPaymentStatus)
      : "unpaid";

    return {
      orderId: String(updated._id ?? orderId),
      status: "cancelled",
      paymentStatus,
      updatedAt: toIsoString(updated.updatedAt) || now.toISOString(),
    };
  }

  const updated = await ordersCollection.findOneAndUpdate(
    {
      _id: orderId,
      sellerId,
      status: currentStatus,
      paymentStatus: "paid",
    },
    {
      $set: {
        status: nextStatus,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new AppError(
      409,
      "Order was updated by another request. Please refresh and try again.",
    );
  }

  const rawPaymentStatus = String(updated.paymentStatus ?? "").toLowerCase();
  const paymentStatus: OrderPaymentStatus = (
    ORDER_PAYMENT_STATUSES as readonly string[]
  ).includes(rawPaymentStatus)
    ? (rawPaymentStatus as OrderPaymentStatus)
    : "unpaid";

  return {
    orderId: String(updated._id ?? orderId),
    status: nextStatus,
    paymentStatus,
    updatedAt: toIsoString(updated.updatedAt) || now.toISOString(),
  };
};

/**
 * Lets the buyer confirm delivery of their own shipped order. Ownership is
 * part of both the lookup and the atomic update filter so a buyer can never
 * mark someone else's order (or an order in another state) as delivered.
 */
export const markOrderDelivered = async (
  req: Request,
): Promise<UpdatedOrderStatus> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (!ObjectId.isValid(req.user.id)) {
    throw new AppError(401, "Unauthorized. Invalid session.");
  }

  const idResult = orderIdParamSchema.safeParse(String(req.params.id ?? ""));
  if (!idResult.success) {
    throw new AppError(
      400,
      idResult.error.issues[0]?.message ?? "Invalid order id.",
    );
  }

  const buyerId = new ObjectId(req.user.id);
  const orderId = new ObjectId(idResult.data);

  const order = await ordersCollection.findOne({ _id: orderId, buyerId });
  if (!order) {
    throw new AppError(404, "Order not found.");
  }

  const currentStatus = String(order.status ?? "")
    .toLowerCase() as OrderStatus;
  const allowedNext = BUYER_ORDER_TRANSITIONS[currentStatus] ?? [];

  if (!allowedNext.includes("delivered")) {
    throw new AppError(
      409,
      currentStatus === "delivered"
        ? "This order has already been marked as delivered."
        : "Only shipped orders can be marked as delivered.",
    );
  }

  if (String(order.paymentStatus ?? "").toLowerCase() !== "paid") {
    throw new AppError(
      409,
      "This order has not been paid yet and cannot be marked as delivered.",
    );
  }

  const now = new Date();
  const updated = await ordersCollection.findOneAndUpdate(
    {
      _id: orderId,
      buyerId,
      status: currentStatus,
      paymentStatus: "paid",
    },
    { $set: { status: "delivered", updatedAt: now } },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new AppError(
      409,
      "Order was updated by another request. Please refresh and try again.",
    );
  }

  const rawPaymentStatus = String(updated.paymentStatus ?? "").toLowerCase();
  const paymentStatus: OrderPaymentStatus = (
    ORDER_PAYMENT_STATUSES as readonly string[]
  ).includes(rawPaymentStatus)
    ? (rawPaymentStatus as OrderPaymentStatus)
    : "unpaid";

  return {
    orderId: String(updated._id ?? orderId),
    status: "delivered",
    paymentStatus,
    updatedAt: toIsoString(updated.updatedAt) || now.toISOString(),
  };
};

export interface AdminOrderPayment {
  transactionId: string;
  method: string;
  status: string;
  amount: number;
  paidAt: string;
  createdAt: string;
}

export interface AdminOrderItem {
  orderId: string;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  shippingAddress: string;
  deliveryNote: string;
  sellerId: string;
  sellerName: string;
  sellerEmail: string;
  sellerBusinessName: string;
  sellerPhone: string;
  itemPrice: number;
  deliveryFee: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  payment: AdminOrderPayment | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOrdersSummary {
  totalOrders: number;
  pendingOrders: number;
  confirmedOrders: number;
  shippedOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  refundedOrders: number;
  paidOrders: number;
  unpaidOrders: number;
  platformRevenue: number;
}

export interface AdminOrdersResult {
  orders: AdminOrderItem[];
  summary: AdminOrdersSummary;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface RawAdminPayment {
  transactionId?: unknown;
  method?: unknown;
  status?: unknown;
  amount?: unknown;
  paidAt?: unknown;
  createdAt?: unknown;
}

interface RawAdminOrder {
  _id?: unknown;
  listingId?: unknown;
  listingTitle?: unknown;
  listingImage?: unknown;
  listingDocTitle?: unknown;
  listingDocImage?: unknown;
  buyerId?: unknown;
  buyerName?: unknown;
  buyerPhone?: unknown;
  buyerDocName?: unknown;
  buyerDocEmail?: unknown;
  buyerDocPhone?: unknown;
  sellerId?: unknown;
  sellerDocName?: unknown;
  sellerDocEmail?: unknown;
  sellerDocBusinessName?: unknown;
  sellerDocPhone?: unknown;
  itemPrice?: unknown;
  deliveryFee?: unknown;
  totalAmount?: unknown;
  status?: unknown;
  paymentStatus?: unknown;
  shippingAddress?: unknown;
  deliveryNote?: unknown;
  paymentDoc?: RawAdminPayment | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface RawAdminOrdersSummary {
  totalOrders?: unknown;
  pendingOrders?: unknown;
  confirmedOrders?: unknown;
  shippedOrders?: unknown;
  deliveredOrders?: unknown;
  cancelledOrders?: unknown;
  refundedOrders?: unknown;
  paidOrders?: unknown;
  unpaidOrders?: unknown;
  platformRevenue?: unknown;
}

const EMPTY_ADMIN_ORDERS_SUMMARY: AdminOrdersSummary = {
  totalOrders: 0,
  pendingOrders: 0,
  confirmedOrders: 0,
  shippedOrders: 0,
  deliveredOrders: 0,
  cancelledOrders: 0,
  refundedOrders: 0,
  paidOrders: 0,
  unpaidOrders: 0,
  platformRevenue: 0,
};

const toAdminOrder = (raw: RawAdminOrder): AdminOrderItem => {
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

  const rawPayment = raw.paymentDoc;
  const hasPaymentRecord =
    Boolean(rawPayment) &&
    (Boolean(toStringValue(rawPayment?.transactionId).trim()) ||
      Boolean(toStringValue(rawPayment?.status).trim()));

  const payment: AdminOrderPayment | null = hasPaymentRecord
    ? {
        transactionId: toStringValue(rawPayment?.transactionId),
        method: toStringValue(rawPayment?.method),
        status: toStringValue(rawPayment?.status),
        amount: toNumberValue(rawPayment?.amount),
        paidAt: toIsoString(rawPayment?.paidAt),
        createdAt: toIsoString(rawPayment?.createdAt),
      }
    : null;

  return {
    orderId: toIdString(raw._id),
    listingId: toIdString(raw.listingId),
    listingTitle,
    listingImage,
    buyerId: toIdString(raw.buyerId),
    buyerName:
      toStringValue(raw.buyerDocName).trim() ||
      toStringValue(raw.buyerName).trim() ||
      "Buyer unavailable",
    buyerEmail: toStringValue(raw.buyerDocEmail).trim(),
    buyerPhone:
      toStringValue(raw.buyerPhone).trim() ||
      toStringValue(raw.buyerDocPhone).trim(),
    shippingAddress: toStringValue(raw.shippingAddress),
    deliveryNote: toStringValue(raw.deliveryNote),
    sellerId: toIdString(raw.sellerId),
    sellerName: toStringValue(raw.sellerDocName).trim() || "Seller unavailable",
    sellerEmail: toStringValue(raw.sellerDocEmail).trim(),
    sellerBusinessName: toStringValue(raw.sellerDocBusinessName).trim(),
    sellerPhone: toStringValue(raw.sellerDocPhone).trim(),
    itemPrice: toNumberValue(raw.itemPrice),
    deliveryFee: toNumberValue(raw.deliveryFee),
    totalAmount: toNumberValue(raw.totalAmount),
    status,
    paymentStatus,
    payment,
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
};

const toNonNegativeInt = (value: unknown): number =>
  Math.max(0, Math.trunc(toNumberValue(value)));

const toAdminOrdersSummary = (
  raw?: RawAdminOrdersSummary,
): AdminOrdersSummary => ({
  totalOrders: toNonNegativeInt(raw?.totalOrders),
  pendingOrders: toNonNegativeInt(raw?.pendingOrders),
  confirmedOrders: toNonNegativeInt(raw?.confirmedOrders),
  shippedOrders: toNonNegativeInt(raw?.shippedOrders),
  deliveredOrders: toNonNegativeInt(raw?.deliveredOrders),
  cancelledOrders: toNonNegativeInt(raw?.cancelledOrders),
  refundedOrders: toNonNegativeInt(raw?.refundedOrders),
  paidOrders: toNonNegativeInt(raw?.paidOrders),
  unpaidOrders: toNonNegativeInt(raw?.unpaidOrders),
  platformRevenue: Math.max(0, toNumberValue(raw?.platformRevenue)),
});

/**
 * Admin-only, platform-wide order monitor. Enriches every order with listing,
 * buyer, seller, and payment records, while summary counts stay global and
 * search/status/payment filters + pagination are applied in MongoDB.
 */
export const getAdminOrders = async (req: Request): Promise<AdminOrdersResult> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "admin") {
    throw new AppError(403, "Only admins can view platform orders.");
  }

  const rawStatus = getQueryString(req.query.status).toLowerCase();
  const status = (ORDER_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as OrderStatus)
    : "";

  const rawPaymentStatus = getQueryString(req.query.paymentStatus).toLowerCase();
  const paymentStatus = (
    ORDER_PAYMENT_STATUSES as readonly string[]
  ).includes(rawPaymentStatus)
    ? (rawPaymentStatus as OrderPaymentStatus)
    : "";

  const q = getQueryString(req.query.q).replace(/^#/, "").trim().slice(0, 100);

  const rawPage = Number(getQueryString(req.query.page));
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const rawLimit = Number(getQueryString(req.query.limit));
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(50, Math.floor(rawLimit))
      : 10;

  const filterStages: Document[] = [];

  const filterMatch: Document = {};
  if (status) filterMatch.status = status;
  if (paymentStatus) filterMatch.paymentStatus = paymentStatus;
  if (Object.keys(filterMatch).length > 0) {
    filterStages.push({ $match: filterMatch });
  }

  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    const searchConditions: Document[] = [
      { listingTitle: regex },
      { buyerName: regex },
      { buyerPhone: regex },
      { shippingAddress: regex },
      { "listingDoc.title": regex },
      { "buyerDoc.name": regex },
      { "buyerDoc.email": regex },
      { "sellerDoc.name": regex },
      { "sellerDoc.email": regex },
      { "sellerDoc.businessName": regex },
    ];

    if (/^[a-f\d]{24}$/i.test(q)) {
      searchConditions.push({ _id: new ObjectId(q) });
    }

    filterStages.push({ $match: { $or: searchConditions } });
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
        localField: "buyerId",
        foreignField: "_id",
        as: "buyerDoc",
      },
    },
    { $unwind: { path: "$buyerDoc", preserveNullAndEmptyArrays: true } },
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
      $lookup: {
        from: paymentsCollection.collectionName,
        let: { orderId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$orderId", "$$orderId"] } } },
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: 1 },
        ],
        as: "paymentDocs",
      },
    },
    {
      $unwind: { path: "$paymentDocs", preserveNullAndEmptyArrays: true },
    },
    {
      $addFields: {
        paymentDoc: "$paymentDocs",
      },
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              pendingOrders: {
                $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
              },
              confirmedOrders: {
                $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] },
              },
              shippedOrders: {
                $sum: { $cond: [{ $eq: ["$status", "shipped"] }, 1, 0] },
              },
              deliveredOrders: {
                $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
              },
              cancelledOrders: {
                $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
              },
              refundedOrders: {
                $sum: { $cond: [{ $eq: ["$status", "refunded"] }, 1, 0] },
              },
              paidOrders: {
                $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] },
              },
              unpaidOrders: {
                $sum: { $cond: [{ $eq: ["$paymentStatus", "unpaid"] }, 1, 0] },
              },
              platformRevenue: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ["$paymentStatus", "paid"] },
                        {
                          $not: [
                            { $in: ["$status", ["cancelled", "refunded"]] },
                          ],
                        },
                      ],
                    },
                    { $ifNull: ["$itemPrice", 0] },
                    0,
                  ],
                },
              },
            },
          },
        ],
        meta: [...filterStages, { $count: "total" }],
        orders: [
          ...filterStages,
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              listingId: 1,
              listingTitle: 1,
              listingImage: 1,
              listingDocTitle: "$listingDoc.title",
              listingDocImage: { $arrayElemAt: ["$listingDoc.images", 0] },
              buyerId: 1,
              buyerName: 1,
              buyerPhone: 1,
              buyerDocName: "$buyerDoc.name",
              buyerDocEmail: "$buyerDoc.email",
              buyerDocPhone: "$buyerDoc.phone",
              sellerId: 1,
              sellerDocName: "$sellerDoc.name",
              sellerDocEmail: "$sellerDoc.email",
              sellerDocBusinessName: "$sellerDoc.businessName",
              sellerDocPhone: "$sellerDoc.phone",
              itemPrice: 1,
              deliveryFee: 1,
              totalAmount: 1,
              status: 1,
              paymentStatus: 1,
              shippingAddress: 1,
              deliveryNote: 1,
              paymentDoc: {
                transactionId: "$paymentDoc.transactionId",
                method: "$paymentDoc.method",
                status: "$paymentDoc.status",
                amount: "$paymentDoc.amount",
                paidAt: "$paymentDoc.paidAt",
                createdAt: "$paymentDoc.createdAt",
              },
              createdAt: 1,
              updatedAt: 1,
            },
          },
        ],
      },
    },
  ];

  const rows = await ordersCollection.aggregate(pipeline).toArray();
  const facet = (rows[0] ?? {}) as {
    orders?: RawAdminOrder[];
    meta?: { total?: number }[];
    summary?: RawAdminOrdersSummary[];
  };

  const orders = (facet.orders ?? []).map(toAdminOrder);
  const summary = facet.summary?.[0]
    ? toAdminOrdersSummary(facet.summary[0])
    : { ...EMPTY_ADMIN_ORDERS_SUMMARY };
  const total = Number(facet.meta?.[0]?.total ?? 0) || 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return { orders, summary, total, page, limit, totalPages };
};
