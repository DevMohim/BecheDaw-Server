import type { ObjectId } from "mongodb";

export const PAYMENT_METHODS = ["stripe", "sslcommerz"] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  "pending",
  "paid",
  "failed",
  "refunded",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface PaymentDoc {
  _id?: ObjectId;
  orderId: ObjectId;
  buyerId: ObjectId;
  /** Stripe Checkout Session id (or gateway transaction id for other methods). */
  transactionId: string;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  gatewayResponse: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
  paidAt?: Date;
}
