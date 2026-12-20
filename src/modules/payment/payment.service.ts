import type { Request } from "express";
import { ObjectId, type Document } from "mongodb";
import Stripe from "stripe";
import stripe from "../../config/stripe.js";
import { client } from "../../config/db.js";
import {
  listingsCollection,
  ordersCollection,
  paymentsCollection,
  userCollection,
} from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import { getPrimaryClientUrl } from "../../config/client.js";
import type { OrderDoc } from "../order/order.interface.js";
import {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  type PaymentMethod,
  type PaymentStatus,
} from "./payment.interface.js";

/**
 * Stripe presentment currency for checkout: BDT (Bangladeshi Taka), a
 * two-decimal currency. Verified in Stripe test mode: Checkout Sessions with
 * `currency: "bdt"` are accepted and the resulting session reports
 * `currency: "bdt"`. To switch to another currency later, also convert the
 * BDT amount in `toStripeAmount` — Stripe rejects unsupported currencies.
 */
const STRIPE_CURRENCY = "bdt";

/** Converts a BDT amount to Stripe's smallest currency unit (paisa). */
const toStripeAmount = (amount: number): number => Math.round(amount * 100);

const getClientUrl = (): string => {
  try {
    return getPrimaryClientUrl();
  } catch (error) {
    throw new AppError(
      500,
      error instanceof Error
        ? error.message
        : "Payment is not configured. Missing CLIENT_URL.",
    );
  }
};

export interface InitPaymentResult {
  url: string;
  sessionId: string;
}

export const initPayment = async (
  orderId: string,
  buyerId: string,
): Promise<InitPaymentResult> => {
  // 1. Validate ids
  if (
    typeof orderId !== "string" ||
    !ObjectId.isValid(orderId) ||
    !ObjectId.isValid(buyerId)
  ) {
    throw new AppError(400, "Invalid order or buyer id.");
  }

  const orderObjectId = new ObjectId(orderId);
  const buyerObjectId = new ObjectId(buyerId);

  // 2. Find the order and make sure it belongs to this buyer
  const order = (await ordersCollection.findOne({
    _id: orderObjectId,
    buyerId: buyerObjectId,
  })) as OrderDoc | null;

  if (!order) {
    throw new AppError(404, "Order not found.");
  }

  // 3. Only pending, unpaid orders can be paid
  if (order.paymentStatus === "paid") {
    throw new AppError(409, "This order has already been paid.");
  }

  if (
    order.status === "cancelled" ||
    order.status === "refunded" ||
    order.status !== "pending"
  ) {
    throw new AppError(409, "This order is no longer awaiting payment.");
  }

  const itemPrice = Number(order.itemPrice);
  const deliveryFee = Number(order.deliveryFee);
  const totalAmount = Number(order.totalAmount);

  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    throw new AppError(400, "Order amount is invalid.");
  }

  // 4. Reuse an open Stripe Checkout Session for this order (no duplicate payments)
  const existingPayment = await paymentsCollection.findOne({
    orderId: orderObjectId,
    method: "stripe",
    status: "pending",
  });

  if (existingPayment) {
    try {
      const existingSession = await stripe.checkout.sessions.retrieve(
        String(existingPayment.transactionId),
      );

      if (existingSession.status === "open" && existingSession.url) {
        return { url: existingSession.url, sessionId: existingSession.id };
      }
    } catch {
      // Session was removed/expired on Stripe; create a fresh one below.
    }
  }

  // 5. Create Stripe Checkout Session from server-side order amounts
  try {
    const clientUrl = getClientUrl();
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];

    if (itemPrice > 0) {
      lineItems.push({
        quantity: 1,
        price_data: {
          currency: STRIPE_CURRENCY,
          unit_amount: toStripeAmount(itemPrice),
          product_data: {
            name: order.listingTitle || "Marketplace item",
          },
        },
      });
    }

    if (Number.isFinite(deliveryFee) && deliveryFee > 0) {
      lineItems.push({
        quantity: 1,
        price_data: {
          currency: STRIPE_CURRENCY,
          unit_amount: toStripeAmount(deliveryFee),
          product_data: {
            name: "Delivery Fee",
          },
        },
      });
    }

    if (lineItems.length === 0) {
      throw new AppError(400, "Order amount is invalid.");
    }

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: lineItems,
      success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${clientUrl}/payment/cancel?order_id=${orderId}`,
      client_reference_id: orderId,
      metadata: {
        orderId,
        buyerId,
      },
    });

    if (!session.url) {
      throw new AppError(
        502,
        "Payment provider did not return a checkout URL.",
      );
    }

    // 6. Keep one pending payment record per order
    const now = new Date();

    if (existingPayment?._id) {
      await paymentsCollection.updateOne(
        { _id: existingPayment._id },
        {
          $set: {
            transactionId: session.id,
            amount: totalAmount,
            gatewayResponse: null,
            updatedAt: now,
          },
        },
      );
    } else {
      await paymentsCollection.insertOne({
        orderId: orderObjectId,
        buyerId: buyerObjectId,
        transactionId: session.id,
        amount: totalAmount,
        method: "stripe",
        status: "pending",
        gatewayResponse: null,
        createdAt: now,
        updatedAt: now,
      });
    }

    // 7. Return the hosted checkout URL
    return { url: session.url, sessionId: session.id };
  } catch (error) {
    if (error instanceof AppError) throw error;

    if (error instanceof Stripe.errors.StripeError) {
      throw new AppError(502, `Payment provider error: ${error.message}`);
    }

    throw error;
  }
};

export const handleSuccessfulPayment = async (
  session: Stripe.Checkout.Session,
) => {
  // 1. Verify payment status
  if (session.payment_status !== "paid") {
    throw new Error("Payment is not completed");
  }

  // 2. Get metadata
  const orderId = session.metadata?.orderId;
  const buyerId = session.metadata?.buyerId;

  if (!orderId || !buyerId) {
    throw new Error("Missing payment metadata");
  }

  if (!ObjectId.isValid(orderId) || !ObjectId.isValid(buyerId)) {
    throw new Error("Invalid metadata ID");
  }

  const orderObjectId = new ObjectId(orderId);
  const buyerObjectId = new ObjectId(buyerId);

  // 3. Start MongoDB transaction
  const mongoSession = client.startSession();

  let result: {
    success: boolean;
    message: string;
  } = {
    success: false,
    message: "Payment processing failed",
  };

  try {
    await mongoSession.withTransaction(async () => {
      // 4. Find order inside transaction
      const order = await ordersCollection.findOne(
        {
          _id: orderObjectId,
          buyerId: buyerObjectId,
        },
        { session: mongoSession },
      );

      if (!order) {
        throw new Error("Order not found");
      }

      // 5. Verify amount and currency
      const stripeAmount = toStripeAmount(Number(order.totalAmount));

      if (
        session.amount_total !== stripeAmount ||
        session.currency !== STRIPE_CURRENCY
      ) {
        throw new Error("Payment amount or currency mismatch");
      }

      // 6. Find payment record
      const payment = await paymentsCollection.findOne(
        {
          transactionId: session.id,
          orderId: orderObjectId,
          buyerId: buyerObjectId,
          amount: order.totalAmount,
          method: "stripe",
        },
        { session: mongoSession },
      );

      if (!payment) {
        throw new Error("Payment record not found");
      }

      // 7. Handle duplicate webhook
      if (payment.status === "paid") {
        if (
          order.paymentStatus === "paid" &&
          (order.status === "confirmed" ||
            order.status === "shipped" ||
            order.status === "delivered")
        ) {
          result = {
            success: true,
            message: "Payment already processed",
          };

          return;
        }

        throw new Error("Payment and order status mismatch");
      }

      if (payment.status !== "pending") {
        throw new Error("Payment is not pending");
      }

      // 8. Update payment
      const paymentResult = await paymentsCollection.updateOne(
        {
          _id: payment._id,
          status: "pending",
        },
        {
          $set: {
            status: "paid",
            gatewayResponse: {
              paymentIntent: session.payment_intent,
              paymentStatus: session.payment_status,
            },
            paidAt: new Date(),
            updatedAt: new Date(),
          },
        },
        { session: mongoSession },
      );

      if (paymentResult.modifiedCount !== 1) {
        throw new Error("Payment update failed");
      }

      // 9. Update order
      // The seller may have confirmed the order before this verified webhook
      // arrived; in that case keep the seller's current status and only mark
      // the order as paid.
      const orderResult = await ordersCollection.updateOne(
        {
          _id: orderObjectId,
          buyerId: buyerObjectId,
          paymentStatus: "unpaid",
          status: { $in: ["pending", "confirmed"] },
        },
        [
          {
            $set: {
              paymentStatus: "paid",
              status: {
                $cond: [
                  { $eq: ["$status", "pending"] },
                  "confirmed",
                  "$status",
                ],
              },
              updatedAt: new Date(),
            },
          },
        ],
        { session: mongoSession },
      );

      if (orderResult.modifiedCount !== 1) {
        throw new Error("Order update failed");
      }

      // 10. Mark the listing as sold so it can't be bought twice
      if (order.listingId) {
        await listingsCollection.updateOne(
          { _id: order.listingId },
          {
            $set: {
              status: "sold",
              updatedAt: new Date(),
            },
          },
          { session: mongoSession },
        );
      }

      result = {
        success: true,
        message: "Payment completed successfully",
      };
    });

    return result;
  } finally {
    // 11. End MongoDB session
    await mongoSession.endSession();
  }
};

export interface AdminTransactionItem {
  transactionId: string;
  paymentId: string;
  orderId: string;
  amount: number;
  method: string;
  status: PaymentStatus;
  gatewayIntent: string;
  gatewayStatus: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  orderFound: boolean;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  orderStatus: string;
  orderPaymentStatus: string;
  orderTotalAmount: number;
  sellerId: string;
  sellerName: string;
  sellerBusinessName: string;
  sellerEmail: string;
  createdAt: string;
  updatedAt: string;
  paidAt: string;
}

export interface AdminTransactionsSummary {
  totalTransactions: number;
  paidTransactions: number;
  pendingTransactions: number;
  failedTransactions: number;
  refundedTransactions: number;
  collectedAmount: number;
}

export interface AdminTransactionsResult {
  transactions: AdminTransactionItem[];
  summary: AdminTransactionsSummary;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface RawAdminTransaction {
  _id?: unknown;
  orderId?: unknown;
  buyerId?: unknown;
  transactionId?: unknown;
  amount?: unknown;
  method?: unknown;
  status?: unknown;
  gatewayResponse?: {
    paymentIntent?: unknown;
    paymentStatus?: unknown;
  } | null;
  createdAt?: unknown;
  updatedAt?: unknown;
  paidAt?: unknown;
  orderDoc?: {
    _id?: unknown;
    status?: unknown;
    paymentStatus?: unknown;
    totalAmount?: unknown;
    listingId?: unknown;
    sellerId?: unknown;
    listingTitle?: unknown;
    listingImage?: unknown;
    buyerName?: unknown;
    buyerPhone?: unknown;
  } | null;
  buyerDoc?: {
    name?: unknown;
    email?: unknown;
    phone?: unknown;
  } | null;
  sellerDoc?: {
    name?: unknown;
    email?: unknown;
    businessName?: unknown;
    phone?: unknown;
  } | null;
  listingDoc?: {
    title?: unknown;
    images?: unknown;
  } | null;
}

interface RawAdminTransactionsSummary {
  totalTransactions?: unknown;
  paidTransactions?: unknown;
  pendingTransactions?: unknown;
  failedTransactions?: unknown;
  refundedTransactions?: unknown;
  collectedAmount?: unknown;
}

const EMPTY_ADMIN_TRANSACTIONS_SUMMARY: AdminTransactionsSummary = {
  totalTransactions: 0,
  paidTransactions: 0,
  pendingTransactions: 0,
  failedTransactions: 0,
  refundedTransactions: 0,
  collectedAmount: 0,
};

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

const toNonNegativeInt = (value: unknown): number =>
  Math.max(0, Math.trunc(toNumberValue(value)));

const toAdminTransaction = (raw: RawAdminTransaction): AdminTransactionItem => {
  const rawStatus = toStringValue(raw.status).toLowerCase();
  const status: PaymentStatus = (
    PAYMENT_STATUSES as readonly string[]
  ).includes(rawStatus)
    ? (rawStatus as PaymentStatus)
    : "pending";

  const rawMethod = toStringValue(raw.method).toLowerCase();
  const method = (PAYMENT_METHODS as readonly string[]).includes(rawMethod)
    ? rawMethod
    : rawMethod || "unknown";

  const orderDoc = raw.orderDoc ?? null;
  const orderDocId = toIdString(orderDoc?._id);
  const orderFound = Boolean(
    orderDocId || toStringValue(orderDoc?.status).trim(),
  );

  const firstListingImage = Array.isArray(raw.listingDoc?.images)
    ? raw.listingDoc.images[0]
    : null;

  const listingTitle =
    toStringValue(raw.listingDoc?.title).trim() ||
    toStringValue(orderDoc?.listingTitle).trim() ||
    "Listing unavailable";

  const listingImage =
    getImageUrl(firstListingImage) ?? getImageUrl(orderDoc?.listingImage);

  const orderStatus = toStringValue(orderDoc?.status).toLowerCase();
  const orderPaymentStatus = toStringValue(orderDoc?.paymentStatus).toLowerCase();

  return {
    transactionId: toStringValue(raw.transactionId).trim(),
    paymentId: toIdString(raw._id),
    orderId: toIdString(raw.orderId),
    amount: toNumberValue(raw.amount),
    method,
    status,
    gatewayIntent: toStringValue(raw.gatewayResponse?.paymentIntent).trim(),
    gatewayStatus: toStringValue(raw.gatewayResponse?.paymentStatus).trim(),
    buyerId: toIdString(raw.buyerId),
    buyerName:
      toStringValue(raw.buyerDoc?.name).trim() ||
      toStringValue(orderDoc?.buyerName).trim() ||
      "Buyer unavailable",
    buyerEmail: toStringValue(raw.buyerDoc?.email).trim(),
    buyerPhone:
      toStringValue(raw.buyerDoc?.phone).trim() ||
      toStringValue(orderDoc?.buyerPhone).trim(),
    orderFound,
    listingId: toIdString(orderDoc?.listingId),
    listingTitle,
    listingImage,
    orderStatus,
    orderPaymentStatus,
    orderTotalAmount: toNumberValue(orderDoc?.totalAmount),
    sellerId: toIdString(orderDoc?.sellerId),
    sellerName: toStringValue(raw.sellerDoc?.name).trim(),
    sellerBusinessName: toStringValue(raw.sellerDoc?.businessName).trim(),
    sellerEmail: toStringValue(raw.sellerDoc?.email).trim(),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
    paidAt: toIsoString(raw.paidAt),
  };
};

const toAdminTransactionsSummary = (
  raw?: RawAdminTransactionsSummary,
): AdminTransactionsSummary => ({
  totalTransactions: toNonNegativeInt(raw?.totalTransactions),
  paidTransactions: toNonNegativeInt(raw?.paidTransactions),
  pendingTransactions: toNonNegativeInt(raw?.pendingTransactions),
  failedTransactions: toNonNegativeInt(raw?.failedTransactions),
  refundedTransactions: toNonNegativeInt(raw?.refundedTransactions),
  collectedAmount: Math.max(0, toNumberValue(raw?.collectedAmount)),
});

/**
 * Admin-only payment/transaction monitor. Payments are enriched with their
 * linked order, listing, buyer, and seller, while every lookup keeps missing
 * relations intact so abandoned checkouts remain visible. Search, status,
 * method, and pagination all run in MongoDB.
 */
export const getAdminTransactions = async (
  req: Request,
): Promise<AdminTransactionsResult> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "admin") {
    throw new AppError(403, "Only admins can view platform transactions.");
  }

  const rawStatus = getQueryString(req.query.status).toLowerCase();
  const status = (PAYMENT_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as PaymentStatus)
    : "";

  const rawMethod = getQueryString(req.query.method).toLowerCase();
  const method = (PAYMENT_METHODS as readonly string[]).includes(rawMethod)
    ? (rawMethod as PaymentMethod)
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
  if (method) filterMatch.method = method;
  if (Object.keys(filterMatch).length > 0) {
    filterStages.push({ $match: filterMatch });
  }

  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    const searchConditions: Document[] = [
      { transactionId: regex },
      { "gatewayResponse.paymentIntent": regex },
      { "buyerDoc.name": regex },
      { "buyerDoc.email": regex },
      { "orderDoc.listingTitle": regex },
      { "listingDoc.title": regex },
      { "sellerDoc.name": regex },
      { "sellerDoc.businessName": regex },
    ];

    if (/^[a-f\d]{24}$/i.test(q)) {
      const objectId = new ObjectId(q);
      searchConditions.push({ orderId: objectId }, { _id: objectId });
    }

    filterStages.push({ $match: { $or: searchConditions } });
  }

  const pipeline: Document[] = [
    {
      $lookup: {
        from: ordersCollection.collectionName,
        localField: "orderId",
        foreignField: "_id",
        as: "orderDocs",
      },
    },
    { $unwind: { path: "$orderDocs", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCollection.collectionName,
        localField: "buyerId",
        foreignField: "_id",
        as: "buyerDocs",
      },
    },
    { $unwind: { path: "$buyerDocs", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCollection.collectionName,
        localField: "orderDocs.sellerId",
        foreignField: "_id",
        as: "sellerDocs",
      },
    },
    { $unwind: { path: "$sellerDocs", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: listingsCollection.collectionName,
        localField: "orderDocs.listingId",
        foreignField: "_id",
        as: "listingDocs",
      },
    },
    { $unwind: { path: "$listingDocs", preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        orderDoc: "$orderDocs",
        buyerDoc: "$buyerDocs",
        sellerDoc: "$sellerDocs",
        listingDoc: "$listingDocs",
      },
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalTransactions: { $sum: 1 },
              paidTransactions: {
                $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] },
              },
              pendingTransactions: {
                $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
              },
              failedTransactions: {
                $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] },
              },
              refundedTransactions: {
                $sum: { $cond: [{ $eq: ["$status", "refunded"] }, 1, 0] },
              },
              collectedAmount: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "paid"] },
                    { $ifNull: ["$amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
        ],
        meta: [...filterStages, { $count: "total" }],
        transactions: [
          ...filterStages,
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              orderId: 1,
              buyerId: 1,
              transactionId: 1,
              amount: 1,
              method: 1,
              status: 1,
              gatewayResponse: 1,
              createdAt: 1,
              updatedAt: 1,
              paidAt: 1,
              orderDoc: {
                _id: "$orderDoc._id",
                status: "$orderDoc.status",
                paymentStatus: "$orderDoc.paymentStatus",
                totalAmount: "$orderDoc.totalAmount",
                listingId: "$orderDoc.listingId",
                sellerId: "$orderDoc.sellerId",
                listingTitle: "$orderDoc.listingTitle",
                listingImage: "$orderDoc.listingImage",
                buyerName: "$orderDoc.buyerName",
                buyerPhone: "$orderDoc.buyerPhone",
              },
              buyerDoc: {
                name: "$buyerDoc.name",
                email: "$buyerDoc.email",
                phone: "$buyerDoc.phone",
              },
              sellerDoc: {
                name: "$sellerDoc.name",
                email: "$sellerDoc.email",
                businessName: "$sellerDoc.businessName",
                phone: "$sellerDoc.phone",
              },
              listingDoc: {
                title: "$listingDoc.title",
                images: "$listingDoc.images",
              },
            },
          },
        ],
      },
    },
  ];

  const rows = await paymentsCollection.aggregate(pipeline).toArray();
  const facet = (rows[0] ?? {}) as {
    transactions?: RawAdminTransaction[];
    meta?: { total?: number }[];
    summary?: RawAdminTransactionsSummary[];
  };

  const transactions = (facet.transactions ?? []).map(toAdminTransaction);
  const summary = facet.summary?.[0]
    ? toAdminTransactionsSummary(facet.summary[0])
    : { ...EMPTY_ADMIN_TRANSACTIONS_SUMMARY };
  const total = Number(facet.meta?.[0]?.total ?? 0) || 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return { transactions, summary, total, page, limit, totalPages };
};
