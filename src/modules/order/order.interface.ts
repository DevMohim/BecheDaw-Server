import type { ObjectId } from "mongodb";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "failed",
  "refunded",
] as const;

export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

/** Flat delivery fee charged on every order (must match the checkout dialog). */
export const DELIVERY_FEE = 60;

export interface OrderDoc {
  _id?: ObjectId;
  buyerId: ObjectId;
  sellerId: ObjectId;
  listingId: ObjectId;
  listingTitle: string;
  listingImage: string | null;
  buyerName: string;
  buyerPhone: string;
  shippingAddress: string;
  deliveryNote: string;
  itemPrice: number;
  deliveryFee: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  createdAt: Date;
  updatedAt: Date;
}
