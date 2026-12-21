import { GoogleGenAI } from "@google/genai";
import { ObjectId } from "mongodb";
import { z } from "zod";

import {
  categoriesCollection,
  listingsCollection,
} from "../../config/collections.js";
import env from "../../config/env.js";
import {
  buildAnswerInput,
  buildIntentInput,
  CHAT_SYSTEM_PROMPT,
  INTENT_RESPONSE_SCHEMA,
  INTENT_SYSTEM_PROMPT,
  OFF_TOPIC_REPLY_BN,
  OFF_TOPIC_REPLY_EN,
  type PromptHistoryMessage,
  type PromptListing,
} from "./chat.prompt.js";

const PUBLIC_LISTING_STATUSES = ["approved", "active"] as const;
const MAX_LISTING_RESULTS = 5;
const MAX_HISTORY_MESSAGES = 10;
const MAX_KEYWORD_TOKENS = 5;
const MAX_CARD_IMAGE_LENGTH = 600;

const INTENT_TIMEOUT_MS = 20_000;
const ANSWER_TIMEOUT_MS = 45_000;

export class ChatConfigError extends Error {
  constructor() {
    super("Chat assistant is not configured.");
    this.name = "ChatConfigError";
  }
}

export class ChatUpstreamError extends Error {
  constructor(message = "The assistant is temporarily unavailable.") {
    super(message);
    this.name = "ChatUpstreamError";
  }
}

export const chatRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Please type a message.")
    .max(1000, "Message must be 1000 characters or fewer."),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z
          .string()
          .trim()
          .min(1, "History messages cannot be empty.")
          .max(2000, "History message is too long."),
      }),
    )
    .max(30, "Too many history messages.")
    .optional()
    .default([]),
});

export type ChatRequest = z.infer<typeof chatRequestSchema>;

const intentSchema = z.object({
  mode: z.enum(["listings", "platform", "off_topic"]).catch("platform"),
  keywords: z.string().catch(""),
  categorySlug: z.string().catch(""),
  condition: z
    .enum(["", "new", "like-new", "used", "refurbished"])
    .catch(""),
  location: z.string().catch(""),
  minPrice: z.number().catch(-1),
  maxPrice: z.number().catch(-1),
});

type ChatIntent = z.infer<typeof intentSchema>;

interface ActiveCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
}

export interface ChatListingCard extends PromptListing {
  image: string | null;
}

let aiClient: GoogleGenAI | null = null;

export const isChatConfigured = (): boolean =>
  Boolean(env.GEMINI_API_KEY?.trim() && env.GEMINI_API_MODEL?.trim());

const getGeminiClient = (): GoogleGenAI => {
  if (!isChatConfigured()) {
    throw new ChatConfigError();
  }

  if (!aiClient) {
    aiClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  }

  return aiClient;
};

interface RequestSignal {
  signal: AbortSignal;
  cleanup: () => void;
}

/**
 * Combines the client-disconnect signal with an upstream timeout so a slow
 * Gemini call can never hold a response open forever.
 */
const createRequestSignal = (
  clientSignal: AbortSignal | undefined,
  timeoutMs: number,
): RequestSignal => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error("Upstream request timed out."));
  }, timeoutMs);
  // Do not keep the Node process alive just for this timer.
  timer.unref?.();

  const onClientAbort = () => controller.abort(clientSignal?.reason);

  if (clientSignal) {
    if (clientSignal.aborted) {
      controller.abort(clientSignal.reason);
    } else {
      clientSignal.addEventListener("abort", onClientAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      clientSignal?.removeEventListener("abort", onClientAbort);
    },
  };
};

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getActiveCategories = async (): Promise<ActiveCategory[]> => {
  const docs = await categoriesCollection
    .find({ isActive: { $ne: false } })
    .project<{
      _id: ObjectId;
      name?: string;
      slug?: string;
      description?: string;
    }>({
      name: 1,
      slug: 1,
      description: 1,
    })
    .toArray();

  return docs
    .filter(
      (doc): doc is {
        _id: ObjectId;
        name: string;
        slug: string;
        description?: string;
      } =>
        typeof doc.name === "string" &&
        doc.name.trim().length > 0 &&
        typeof doc.slug === "string" &&
        doc.slug.trim().length > 0,
    )
    .map((doc) => ({
      id: String(doc._id),
      name: doc.name,
      slug: doc.slug,
      description:
        typeof doc.description === "string" ? doc.description : "",
    }));
};

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

const extractIntent = async (args: {
  message: string;
  history: PromptHistoryMessage[];
  categories: ActiveCategory[];
  signal: AbortSignal;
}): Promise<ChatIntent> => {
  const ai = getGeminiClient();

  const request = () =>
    ai.interactions.create(
      {
        model: env.GEMINI_API_MODEL,
        system_instruction: INTENT_SYSTEM_PROMPT,
        input: buildIntentInput({
          message: args.message,
          history: args.history,
          categories: args.categories.map(({ name, slug }) => ({ name, slug })),
        }),
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: INTENT_RESPONSE_SCHEMA,
        },
      },
      { signal: args.signal },
    );

  let interaction: Awaited<ReturnType<typeof request>>;
  try {
    interaction = await request();
  } catch (error) {
    // Hosted models occasionally answer with a transient 5xx (e.g. high
    // demand). One quick retry keeps the chat usable without hiding errors.
    if (args.signal.aborted) throw error;
    await delay(600);
    if (args.signal.aborted) throw new ChatUpstreamError();
    interaction = await request();
  }

  const raw = interaction.output_text?.trim() ?? "";
  if (!raw) {
    throw new ChatUpstreamError("The assistant could not understand the request.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ChatUpstreamError("The assistant could not understand the request.");
  }

  const result = intentSchema.safeParse(parsed);
  if (!result.success) {
    throw new ChatUpstreamError("The assistant could not understand the request.");
  }

  return result.data;
};

const KEYWORD_STOPWORDS = new Set([
  "used",
  "new",
  "like",
  "second",
  "secondhand",
  "hand",
  "pre",
  "owned",
  "preowned",
  "refurbished",
  "cheap",
  "cheapest",
  "best",
  "good",
  "under",
  "below",
  "above",
  "over",
  "around",
  "within",
  "budget",
  "price",
  "taka",
  "tk",
  "bdt",
  "in",
  "at",
  "near",
  "for",
  "from",
  "to",
  "a",
  "an",
  "the",
  "of",
  "and",
  "or",
  "with",
  "without",
  "please",
  "show",
  "find",
  "search",
  "looking",
  "look",
  "want",
  "need",
  "buy",
  "get",
  "any",
  "some",
  "available",
  "availability",
  "item",
  "items",
  "product",
  "products",
  "listing",
  "listings",
  "something",
  "me",
  "my",
  "i",
  "is",
  "are",
  "there",
  "do",
  "you",
  "have",
  "has",
  "what",
  "which",
  "about",
]);

/**
 * Light plural handling so a keyword like "laptops" or "watches" still
 * matches titles/descriptions that use the singular form.
 */
const getTokenVariants = (token: string): string[] => {
  const variants = new Set<string>([token]);

  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    variants.add(token.slice(0, -1));
    if (token.length > 4 && token.endsWith("es")) {
      variants.add(token.slice(0, -2));
    }
  }

  return Array.from(variants);
};

const tokenizeKeywords = (keywords: string): string[] => {
  const tokens = keywords
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !KEYWORD_STOPWORDS.has(token));

  return Array.from(new Set(tokens)).slice(0, MAX_KEYWORD_TOKENS);
};

const toPrice = (value: number): number | null =>
  Number.isFinite(value) && value >= 0 ? value : null;

const getListingImage = (listing: Record<string, unknown>): string | null => {
  const images = listing.images;
  if (!Array.isArray(images) || images.length === 0) return null;

  const first = images[0] as unknown;
  const url =
    typeof first === "string"
      ? first
      : first && typeof first === "object" && "url" in first
        ? (first as { url?: unknown }).url
        : null;

  if (
    typeof url !== "string" ||
    url.length > MAX_CARD_IMAGE_LENGTH ||
    !/^https?:\/\//i.test(url)
  ) {
    return null;
  }

  return url;
};

const findMatchingListings = async (args: {
  intent: ChatIntent;
  categories: ActiveCategory[];
}): Promise<ChatListingCard[]> => {
  const { intent, categories } = args;

  const categoryBySlug = new Map(
    categories.map((category) => [category.slug, category]),
  );
  const categoryById = new Map(
    categories.map((category) => [category.id, category]),
  );

  const conditions: Record<string, unknown>[] = [
    { status: { $in: [...PUBLIC_LISTING_STATUSES] } },
  ];

  const locationTokens = new Set(
    intent.location
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean),
  );
  // Some models repeat the location inside `keywords`; drop those tokens so
  // they do not accidentally become title/description filters.
  const tokens = tokenizeKeywords(intent.keywords).filter(
    (token) => !locationTokens.has(token),
  );
  for (const token of tokens) {
    const regex = new RegExp(
      getTokenVariants(token).map(escapeRegex).join("|"),
      "i",
    );

    // A product word can also describe a category (e.g. "phone" -> "Mobile
    // Phones", "laptop" -> "Computers & Accessories"), and listing titles do
    // not always repeat the category word. Treat listings in such a category
    // as matches for that token.
    const matchingCategoryIds = categories
      .filter(
        (item) =>
          regex.test(item.name) ||
          regex.test(item.slug.replace(/-/g, " ")) ||
          regex.test(item.description),
      )
      .filter((item) => ObjectId.isValid(item.id))
      .map((item) => new ObjectId(item.id));

    const keywordOr: Record<string, unknown>[] = [
      { title: regex },
      { description: regex },
    ];
    if (matchingCategoryIds.length > 0) {
      keywordOr.push({ categoryId: { $in: matchingCategoryIds } });
    }

    conditions.push({ $or: keywordOr });
  }

  const category = intent.categorySlug
    ? categoryBySlug.get(intent.categorySlug)
    : undefined;
  if (category && ObjectId.isValid(category.id)) {
    conditions.push({ categoryId: new ObjectId(category.id) });
  }

  if (intent.condition) {
    conditions.push({ condition: intent.condition });
  }

  const location = intent.location.trim().slice(0, 60);
  if (location) {
    conditions.push({ location: new RegExp(escapeRegex(location), "i") });
  }

  let minPrice = toPrice(intent.minPrice);
  let maxPrice = toPrice(intent.maxPrice);
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }

  if (minPrice !== null || maxPrice !== null) {
    const priceFilter: Record<string, number> = {};
    if (minPrice !== null) priceFilter.$gte = minPrice;
    if (maxPrice !== null) priceFilter.$lte = maxPrice;
    conditions.push({ price: priceFilter });
  }

  const docs = await listingsCollection
    .find({ $and: conditions })
    .project<Record<string, unknown>>({
      _id: 1,
      title: 1,
      price: 1,
      condition: 1,
      location: 1,
      categoryId: 1,
      images: 1,
      createdAt: 1,
    })
    .sort({ createdAt: -1 })
    .limit(MAX_LISTING_RESULTS)
    .toArray();

  return docs
    .filter(
      (doc) =>
        typeof doc.title === "string" &&
        typeof doc.price === "number" &&
        Number.isFinite(doc.price),
    )
    .map((doc) => {
      const categoryId = String(doc.categoryId ?? "");
      return {
        id: String(doc._id),
        title: doc.title as string,
        price: doc.price as number,
        condition: typeof doc.condition === "string" ? doc.condition : "",
        location: typeof doc.location === "string" ? doc.location : "",
        categoryName: categoryById.get(categoryId)?.name ?? "Uncategorized",
        image: getListingImage(doc),
      };
    });
};

const containsBangla = (value: string) => /[\u0980-\u09FF]/.test(value);

export interface ChatPipelineEvents {
  onStatus: (stage: "thinking" | "searching" | "writing") => void;
  onListings: (listings: ChatListingCard[]) => void;
  onDelta: (text: string) => void;
  isAborted: () => boolean;
}

/**
 * Runs the full chat pipeline and reports progress through `events`.
 * The caller owns transport concerns (SSE framing, timeouts, error replies).
 */
export const runChatPipeline = async (args: {
  request: ChatRequest;
  clientSignal: AbortSignal;
  events: ChatPipelineEvents;
}): Promise<void> => {
  const { request, clientSignal, events } = args;
  const ai = getGeminiClient();

  const history: PromptHistoryMessage[] = request.history
    .slice(-MAX_HISTORY_MESSAGES)
    .map((item) => ({ role: item.role, content: item.content }));

  events.onStatus("thinking");

  const categories = await getActiveCategories();

  const intentSignal = createRequestSignal(clientSignal, INTENT_TIMEOUT_MS);
  let intent: ChatIntent;
  try {
    intent = await extractIntent({
      message: request.message,
      history,
      categories,
      signal: intentSignal.signal,
    });
  } catch (error) {
    if (clientSignal.aborted) throw error;
    if (error instanceof ChatUpstreamError) throw error;
    throw new ChatUpstreamError();
  } finally {
    intentSignal.cleanup();
  }

  if (events.isAborted()) return;

  if (intent.mode === "off_topic") {
    events.onDelta(
      containsBangla(request.message)
        ? OFF_TOPIC_REPLY_BN
        : OFF_TOPIC_REPLY_EN,
    );
    return;
  }

  let listings: ChatListingCard[] = [];

  if (intent.mode === "listings") {
    events.onStatus("searching");
    listings = await findMatchingListings({ intent, categories });
    if (events.isAborted()) return;
    events.onListings(listings);
  }

  events.onStatus("writing");

  const promptListings: PromptListing[] = listings.map((listing) => ({
    id: listing.id,
    title: listing.title,
    price: listing.price,
    condition: listing.condition,
    location: listing.location,
    categoryName: listing.categoryName,
  }));

  const answerSignal = createRequestSignal(clientSignal, ANSWER_TIMEOUT_MS);
  let emittedAny = false;

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (answerSignal.signal.aborted || events.isAborted()) break;

      try {
        const stream = await ai.interactions.create(
          {
            model: env.GEMINI_API_MODEL,
            system_instruction: CHAT_SYSTEM_PROMPT,
            input: buildAnswerInput({
              message: request.message,
              history,
              categories: categories.map(({ name, slug }) => ({ name, slug })),
              listings: promptListings,
            }),
            stream: true,
            store: false,
          },
          { signal: answerSignal.signal },
        );

        for await (const event of stream) {
          if (events.isAborted()) break;

          if (event.event_type === "error") {
            throw new ChatUpstreamError();
          }

          if (
            event.event_type === "step.delta" &&
            event.delta.type === "text"
          ) {
            const text = event.delta.text;
            if (text) {
              emittedAny = true;
              events.onDelta(text);
            }
          }
        }

        if (emittedAny || events.isAborted()) break;
        // Empty stream: retry once below instead of showing a blank bubble.
      } catch (error) {
        if (clientSignal.aborted || events.isAborted()) throw error;
        if (emittedAny || attempt === 1) {
          if (error instanceof ChatUpstreamError) throw error;
          throw new ChatUpstreamError();
        }
        await delay(600);
      }
    }
  } finally {
    answerSignal.cleanup();
  }

  if (!emittedAny && !events.isAborted()) {
    throw new ChatUpstreamError("The assistant returned an empty reply.");
  }
};
