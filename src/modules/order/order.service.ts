import type { Request } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";

import {
  listingsCollection,
  ordersCollection,
  userCollection,
} from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import {
  DELIVERY_FEE,
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  SELLER_ORDER_TRANSITIONS,
  type OrderDoc,
  type OrderPaymentStatus,
  type OrderStatus,
} from "./order.interface.js";

const PUBLIC_LISTING_STATUSES = ["approved", "active"] as const;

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

  if (existingOrder?._id) {
    await ordersCollection.updateOne(
      { _id: existingOrder._id },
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

  const orderDoc: OrderDoc = {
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

  const result = await ordersCollection.insertOne({ ...orderDoc });

  return {
    orderId: String(result.insertedId),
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

export const getOrderById = async (_req: Request): Promise<never> => {
  throw new AppError(501, "Fetching a single order is not implemented yet");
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
                    { $ifNull: ["$totalAmount", 0] },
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

  const now = new Date();
  const updated = await ordersCollection.findOneAndUpdate(
    {
      _id: orderId,
      sellerId,
      status: currentStatus,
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
