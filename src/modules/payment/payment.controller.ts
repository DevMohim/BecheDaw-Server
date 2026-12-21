import { Request, Response, NextFunction } from "express";
import {
  getAdminTransactions,
  handleFailedPayment,
  handleSuccessfulPayment,
  initPayment,
} from "./payment.service.js";
import Stripe from "stripe";
import stripe from "../../config/stripe.js";

export const initPaymentController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { orderId } = req.body;

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    // Authenticated user ID
    const buyerId = req.user.id;

    const result = await initPayment(orderId, buyerId);

    return res.status(200).json({
      success: true,
      message: "Payment session created successfully",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getAdminTransactionsController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await getAdminTransactions(req);

    return res.status(200).json({
      success: true,
      message: "Admin transactions retrieved successfully",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const stripeWebhookController = async (req: Request, res: Response) => {
  const signature = req.headers["stripe-signature"];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!signature) {
    return res.status(400).json({
      success: false,
      message: "Missing Stripe signature",
    });
  }

  if (!webhookSecret) {
    console.error("STRIPE_WEBHOOK_SECRET is not configured");
    return res.status(500).json({
      success: false,
      message: "Stripe webhook is not configured",
    });
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
  } catch (error) {
    console.error("Webhook signature verification failed:", error);

    return res.status(400).json({
      success: false,
      message: "Invalid webhook signature",
    });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;

        const result = await handleSuccessfulPayment(session);
        console.log(`Stripe ${event.type}: ${result.message}`);

        break;
      }

      case "checkout.session.async_payment_failed":
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;

        await handleFailedPayment(session);

        break;
      }

      default:
        console.log(`Unhandled event: ${event.type}`);
    }

    return res.status(200).json({
      received: true,
    });
  } catch (error) {
    console.error("Webhook processing error:", error);

    return res.status(500).json({
      success: false,
      message: "Webhook processing failed",
    });
  }
};
