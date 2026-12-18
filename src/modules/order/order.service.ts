import type { Request } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";

import {
  listingsCollection,
  ordersCollection,
} from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import { DELIVERY_FEE, type OrderDoc } from "./order.interface.js";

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

export const getMyOrders = async (_req: Request): Promise<never> => {
  throw new AppError(501, "Fetching orders is not implemented yet");
};

export const getOrderById = async (_req: Request): Promise<never> => {
  throw new AppError(501, "Fetching a single order is not implemented yet");
};

export const updateOrderStatus = async (_req: Request): Promise<never> => {
  throw new AppError(501, "Updating order status is not implemented yet");
};
