import { ObjectId } from "mongodb";
import Stripe from "stripe";
import stripe from "../../config/stripe.js";
import { client } from "../../config/db.js";
import { listingsCollection, ordersCollection, paymentsCollection, } from "../../config/collections.js";
import AppError from "../../errors/appError.js";
/**
 * Stripe currency for checkout. BDT is used for now.
 * To switch to USD later: change this constant and convert the BDT amount to
 * USD in `toStripeAmount` (Stripe does not support BDT on most accounts).
 */
const STRIPE_CURRENCY = "bdt";
/** Converts a BDT amount to Stripe's smallest currency unit (paisa). */
const toStripeAmount = (amount) => Math.round(amount * 100);
const getClientUrl = () => {
    const url = process.env.CLIENT_URL ?? process.env.NEXT_PUBLIC_CLIENT_URL;
    if (url)
        return url.replace(/\/+$/, "");
    if (process.env.NODE_ENV === "production") {
        throw new AppError(500, "Payment is not configured. Missing CLIENT_URL.");
    }
    return "http://localhost:3000";
};
export const initPayment = async (orderId, buyerId) => {
    // 1. Validate ids
    if (typeof orderId !== "string" ||
        !ObjectId.isValid(orderId) ||
        !ObjectId.isValid(buyerId)) {
        throw new AppError(400, "Invalid order or buyer id.");
    }
    const orderObjectId = new ObjectId(orderId);
    const buyerObjectId = new ObjectId(buyerId);
    // 2. Find the order and make sure it belongs to this buyer
    const order = (await ordersCollection.findOne({
        _id: orderObjectId,
        buyerId: buyerObjectId,
    }));
    if (!order) {
        throw new AppError(404, "Order not found.");
    }
    // 3. Only pending, unpaid orders can be paid
    if (order.paymentStatus === "paid") {
        throw new AppError(409, "This order has already been paid.");
    }
    if (order.status === "cancelled" ||
        order.status === "refunded" ||
        order.status !== "pending") {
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
            const existingSession = await stripe.checkout.sessions.retrieve(String(existingPayment.transactionId));
            if (existingSession.status === "open" && existingSession.url) {
                return { url: existingSession.url, sessionId: existingSession.id };
            }
        }
        catch {
            // Session was removed/expired on Stripe; create a fresh one below.
        }
    }
    // 5. Create Stripe Checkout Session from server-side order amounts
    try {
        const clientUrl = getClientUrl();
        const lineItems = [];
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
            throw new AppError(502, "Payment provider did not return a checkout URL.");
        }
        // 6. Keep one pending payment record per order
        const now = new Date();
        if (existingPayment?._id) {
            await paymentsCollection.updateOne({ _id: existingPayment._id }, {
                $set: {
                    transactionId: session.id,
                    amount: totalAmount,
                    gatewayResponse: null,
                    updatedAt: now,
                },
            });
        }
        else {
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
    }
    catch (error) {
        if (error instanceof AppError)
            throw error;
        if (error instanceof Stripe.errors.StripeError) {
            throw new AppError(502, `Payment provider error: ${error.message}`);
        }
        throw error;
    }
};
export const handleSuccessfulPayment = async (session) => {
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
    let result = {
        success: false,
        message: "Payment processing failed",
    };
    try {
        await mongoSession.withTransaction(async () => {
            // 4. Find order inside transaction
            const order = await ordersCollection.findOne({
                _id: orderObjectId,
                buyerId: buyerObjectId,
            }, { session: mongoSession });
            if (!order) {
                throw new Error("Order not found");
            }
            // 5. Verify amount and currency
            const stripeAmount = toStripeAmount(Number(order.totalAmount));
            if (session.amount_total !== stripeAmount ||
                session.currency !== STRIPE_CURRENCY) {
                throw new Error("Payment amount or currency mismatch");
            }
            // 6. Find payment record
            const payment = await paymentsCollection.findOne({
                transactionId: session.id,
                orderId: orderObjectId,
                buyerId: buyerObjectId,
                amount: order.totalAmount,
                method: "stripe",
            }, { session: mongoSession });
            if (!payment) {
                throw new Error("Payment record not found");
            }
            // 7. Handle duplicate webhook
            if (payment.status === "paid") {
                if (order.paymentStatus === "paid" &&
                    (order.status === "confirmed" ||
                        order.status === "shipped" ||
                        order.status === "delivered")) {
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
            const paymentResult = await paymentsCollection.updateOne({
                _id: payment._id,
                status: "pending",
            }, {
                $set: {
                    status: "paid",
                    gatewayResponse: {
                        paymentIntent: session.payment_intent,
                        paymentStatus: session.payment_status,
                    },
                    paidAt: new Date(),
                    updatedAt: new Date(),
                },
            }, { session: mongoSession });
            if (paymentResult.modifiedCount !== 1) {
                throw new Error("Payment update failed");
            }
            // 9. Update order
            // The seller may have confirmed the order before this verified webhook
            // arrived; in that case keep the seller's current status and only mark
            // the order as paid.
            const orderResult = await ordersCollection.updateOne({
                _id: orderObjectId,
                buyerId: buyerObjectId,
                paymentStatus: "unpaid",
                status: { $in: ["pending", "confirmed"] },
            }, [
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
            ], { session: mongoSession });
            if (orderResult.modifiedCount !== 1) {
                throw new Error("Order update failed");
            }
            // 10. Mark the listing as sold so it can't be bought twice
            if (order.listingId) {
                await listingsCollection.updateOne({ _id: order.listingId }, {
                    $set: {
                        status: "sold",
                        updatedAt: new Date(),
                    },
                }, { session: mongoSession });
            }
            result = {
                success: true,
                message: "Payment completed successfully",
            };
        });
        return result;
    }
    finally {
        // 11. End MongoDB session
        await mongoSession.endSession();
    }
};
