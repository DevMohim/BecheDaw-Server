import express from "express";
import cors from "cors";
import apiRouter from "./routes/index.js";
import globalErrorHandler from "./middlewares/globalErrorHandler.js";
import dotenv from "dotenv";
import { stripeWebhookController } from "./modules/payment/payment.controller.js";
import dashboardRouter from "./modules/dashboard/dashboard.route.js";
import { chatRouter } from "./modules/chat/chat.route.js";
import { getClientOrigins } from "./config/client.js";

dotenv.config();

const app = express();

// Behind Render/Vercel/other reverse proxies, trust one hop so `req.ip`
// reflects the real client (used by the chat rate limiter) instead of the
// proxy's shared address.
app.set("trust proxy", 1);

/**
 * Stripe webhook endpoint. This is intentionally mounted OUTSIDE `/api/v1`
 * and BEFORE `express.json()` because Stripe signature verification needs the
 * raw request body.
 *
 * Register this exact URL in Stripe (Dashboard → Developers → Webhooks, or
 * `stripe listen --forward-to <server>/api/payments/webhook`):
 *   Local:       http://localhost:8000/api/payments/webhook
 *   Production:  https://<server-domain>/api/payments/webhook
 * Event to subscribe to: `checkout.session.completed`
 */
const STRIPE_WEBHOOK_PATH = "/api/payments/webhook";

app.post(
  STRIPE_WEBHOOK_PATH,
  express.raw({ type: "application/json" }),
  stripeWebhookController,
);

// Explicit CORS allowlist from CLIENT_URL / NEXT_PUBLIC_CLIENT_URL
// (comma-separated origins supported).
const allowedOrigins = getClientOrigins();
console.log("CORS allowed origins:", allowedOrigins);

app.use(
  cors({
    origin(origin, callback) {
      // Requests without an Origin header (curl, server-to-server, same-origin)
      // are not subject to browser CORS and are allowed through.
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      // Do not attach CORS headers so the browser blocks the response.
      callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 86400,
  }),
);
app.use(express.json());

app.get("/", (req, res) => {
  res.send({ success: true, message: "Welcome to BecheDaw API" });
});

app.use("/api/v1", apiRouter);
// Challenge specification names the assistant endpoint `/api/ai/chat`.
// Keep `/api/v1/chat` (used by the client) and expose the canonical alias too.
app.use("/api/ai/chat", chatRouter);
// Canonical dashboard path requested by the seller overview page.
app.use("/api/dashboard", dashboardRouter);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

app.use(globalErrorHandler);

export default app;
