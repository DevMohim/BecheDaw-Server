import { Router, type Request, type Response } from "express";

import {
  ChatConfigError,
  ChatUpstreamError,
  chatRequestSchema,
  isChatConfigured,
  runChatPipeline,
} from "./chat.service.js";

export const chatRouter = Router();

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const RATE_LIMIT_MAX_BUCKETS = 5_000;

const rateBuckets = new Map<string, number[]>();

const isRateLimited = (key: string): boolean => {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (rateBuckets.size > RATE_LIMIT_MAX_BUCKETS) {
    for (const [bucketKey, timestamps] of rateBuckets) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
        rateBuckets.delete(bucketKey);
      }
    }
  }

  const recent = (rateBuckets.get(key) ?? []).filter((time) => time > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateBuckets.set(key, recent);
    return true;
  }

  recent.push(now);
  rateBuckets.set(key, recent);
  return false;
};

const sendSseEvent = (res: Response, event: string, data: unknown) => {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

const FRIENDLY_UPSTREAM_ERROR =
  "The assistant is temporarily unavailable. Please try again in a moment.";
const FRIENDLY_UNKNOWN_ERROR =
  "Something went wrong while preparing the reply. Please try again.";

/**
 * POST /api/v1/chat
 *
 * Public, read-only shopping assistant. Responds with Server-Sent Events:
 *   status   -> { stage: "thinking" | "searching" | "writing" }
 *   listings -> { items: ChatListingCard[] }
 *   delta    -> { text: string }
 *   done     -> { success: true }
 *   error    -> { message: string }
 */
chatRouter.post("/", async (req: Request, res: Response) => {
  const parsed = chatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    res.status(400).json({
      success: false,
      message: firstIssue?.message ?? "Invalid chat request.",
    });
    return;
  }

  if (isRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({
      success: false,
      message: "You are sending messages too quickly. Please wait a moment and try again.",
    });
    return;
  }

  if (!isChatConfigured()) {
    res.status(503).json({
      success: false,
      message: "The assistant is not configured yet. Please try again later.",
    });
    return;
  }

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const controller = new AbortController();
  let completed = false;

  res.on("close", () => {
    if (!completed) {
      controller.abort(new Error("Client disconnected."));
    }
  });

  try {
    await runChatPipeline({
      request: parsed.data,
      clientSignal: controller.signal,
      events: {
        onStatus: (stage) => sendSseEvent(res, "status", { stage }),
        onListings: (items) => sendSseEvent(res, "listings", { items }),
        onDelta: (text) => sendSseEvent(res, "delta", { text }),
        isAborted: () => controller.signal.aborted,
      },
    });

    if (!controller.signal.aborted) {
      sendSseEvent(res, "done", { success: true });
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      if (error instanceof ChatConfigError) {
        console.error("chat error: assistant is not configured");
        sendSseEvent(res, "error", {
          message: "The assistant is not configured yet. Please try again later.",
        });
      } else if (error instanceof ChatUpstreamError) {
        console.error("chat upstream error:", error.message);
        sendSseEvent(res, "error", { message: FRIENDLY_UPSTREAM_ERROR });
      } else {
        console.error("chat error:", error);
        sendSseEvent(res, "error", { message: FRIENDLY_UNKNOWN_ERROR });
      }
    }
  } finally {
    completed = true;
    if (!res.writableEnded) {
      res.end();
    }
  }
});
