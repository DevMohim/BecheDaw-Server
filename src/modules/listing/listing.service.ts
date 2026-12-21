import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";

import {
  categoriesCollection,
  listingsCollection,
  reviewsCollection,
  userCollection,
} from "../../config/collections.js";
import deleteFromCloudinary from "../../utils/delete-from-cloudinary.js";
import uploadToCloudinary from "../../utils/upload-to-cloudinary.js";
import {
  LISTING_CONDITIONS,
  LISTING_STATUSES,
  type ListingDoc,
  type ListingStatus,
} from "./listing.type.js";

interface ListingImage {
  url: string;
  public_id?: string;
}

const createListingSchema = z.object({
  title: z
    .string()
    .trim()
    .min(5, "Title must be at least 5 characters")
    .max(120, "Title must be at most 120 characters"),
  description: z
    .string()
    .trim()
    .min(20, "Description must be at least 20 characters")
    .max(5000, "Description must be at most 5000 characters"),
  categoryId: z.string().trim().min(1, "Category is required"),
  condition: z.enum(LISTING_CONDITIONS),
  price: z.coerce
    .number({ error: "Price must be a valid number" })
    .positive("Price must be greater than 0")
    .max(100000000, "Price is too large"),
  location: z
    .string()
    .trim()
    .min(2, "Location is required")
    .max(120, "Location must be at most 120 characters"),
});

const MAX_IMAGES = 5;
const PUBLIC_LISTING_STATUSES = ["approved", "active"] as const;

interface CloudinaryUploadResult {
  secure_url: string;
  public_id: string;
}

export const createListing = async (req: Request, res: Response) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];

  if (files.length === 0) {
    return res.status(400).json({
      success: false,
      message: "At least one image is required",
    });
  }

  if (files.length > MAX_IMAGES) {
    return res.status(400).json({
      success: false,
      message: `You can upload at most ${MAX_IMAGES} images`,
    });
  }

  const parsed = createListingSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid listing data",
    });
  }

  const { title, description, categoryId, condition, price, location } =
    parsed.data;

  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized. Please sign in.",
    });
  }

  if (!ObjectId.isValid(categoryId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid category",
    });
  }

  const category = await categoriesCollection.findOne({
    _id: new ObjectId(categoryId),
    isActive: { $ne: false },
  });

  if (!category) {
    return res.status(404).json({
      success: false,
      message: "Selected category was not found or is inactive",
    });
  }

  const uploadedPublicIds: string[] = [];

  try {
    const images = await Promise.all(
      files.map(async (file) => {
        const result = (await uploadToCloudinary(
          file,
        )) as CloudinaryUploadResult;
        uploadedPublicIds.push(result.public_id);
        return result.secure_url;
      }),
    );

    const now = new Date();
    // Never trust client-sent sellerId, status, isFeatured or views.
    const listing: ListingDoc = {
      title,
      description,
      images,
      price,
      categoryId: new ObjectId(categoryId),
      condition,
      location,
      sellerId: new ObjectId(req.user.id),
      status: "pending",
      isFeatured: false,
      views: 0,
      createdAt: now,
      updatedAt: now,
    };

    const result = await listingsCollection.insertOne(listing);

    return res.status(201).json({
      success: true,
      message: "Listing created successfully. It will be visible after admin approval.",
      data: { _id: result.insertedId, ...listing },
    });
  } catch (err) {
    // Best-effort cleanup so failed creates don't leave orphaned uploads.
    await Promise.allSettled(
      uploadedPublicIds.map((publicId) => deleteFromCloudinary(publicId)),
    );
    console.log("create listing error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to create listing",
    });
  }
};

/**
 * Returns the signed-in seller's own listings (newest first), with the
 * category name resolved for display. `sellerId` always comes from the
 * verified session so one seller can never read another's drafts.
 */
export const getMyListings = async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized. Please sign in.",
    });
  }

  try {
    const listings = await listingsCollection
      .find({ sellerId: new ObjectId(req.user.id) })
      .sort({ createdAt: -1 })
      .toArray();

    const categoryIds = Array.from(
      new Set(listings.map((listing) => String(listing.categoryId))),
    )
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const categories =
      categoryIds.length > 0
        ? await categoriesCollection
            .find({ _id: { $in: categoryIds } })
            .project<{ _id: ObjectId; name: string }>({ name: 1 })
            .toArray()
        : [];

    const categoryNames = new Map(
      categories.map((category) => [String(category._id), category.name]),
    );

    const data = listings.map((listing) => ({
      _id: String(listing._id),
      title: listing.title as string,
      description: listing.description as string,
      images: ((listing.images as ListingImage[] | undefined) ?? []).map(
        (image) => (typeof image === "string" ? image : image.url),
      ),
      price: listing.price as number,
      categoryId: String(listing.categoryId),
      categoryName: categoryNames.get(String(listing.categoryId)) ?? "Uncategorized",
      condition: listing.condition as string,
      location: listing.location as string,
      status: listing.status as string,
      isFeatured: Boolean(listing.isFeatured),
      views: typeof listing.views === "number" ? listing.views : 0,
      createdAt: listing.createdAt as Date,
      updatedAt: listing.updatedAt as Date,
    }));

    return res.send({
      success: true,
      message: "Listings retrieved successfully",
      data,
    });
  } catch (err) {
    console.log("get my listings error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve listings",
    });
  }
};

const toSellerListing = (
  listing: Record<string, unknown>,
  categoryName: string,
) => ({
  _id: String(listing._id),
  title: listing.title as string,
  description: listing.description as string,
  images: getListingImages(listing),
  price: listing.price as number,
  categoryId: String(listing.categoryId),
  categoryName,
  condition: listing.condition as string,
  location: listing.location as string,
  status: listing.status as string,
  isFeatured: Boolean(listing.isFeatured),
  views: typeof listing.views === "number" ? listing.views : 0,
  createdAt: listing.createdAt as Date,
  updatedAt: listing.updatedAt as Date,
});

/**
 * Returns one of the signed-in seller's own listings for the edit form.
 * Ownership is enforced in the query so sellers cannot read others' drafts.
 */
export const getMySingleListing = async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized. Please sign in.",
    });
  }

  const id = String(req.params.id ?? "");
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid listing id",
    });
  }

  try {
    const listing = await listingsCollection.findOne({
      _id: new ObjectId(id),
      sellerId: new ObjectId(req.user.id),
    });

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: "Listing not found",
      });
    }

    let categoryName = "Uncategorized";
    if (ObjectId.isValid(String(listing.categoryId))) {
      const category = await categoriesCollection.findOne(
        { _id: new ObjectId(String(listing.categoryId)) },
        { projection: { name: 1 } },
      );
      if (category && typeof category.name === "string") {
        categoryName = category.name;
      }
    }

    return res.send({
      success: true,
      message: "Listing retrieved successfully",
      data: toSellerListing(listing as Record<string, unknown>, categoryName),
    });
  } catch (err) {
    console.log("get my single listing error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve listing",
    });
  }
};

/**
 * Lets an approved seller edit their own listing. Any edit sends the listing
 * back to `pending` review (and clears the featured flag) so admins keep
 * moderation control over what goes live. `existingImages` must be a subset
 * of the listing's current images; new files are uploaded to Cloudinary.
 */
export const updateListingBySeller = async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized. Please sign in.",
    });
  }

  const id = String(req.params.id ?? "");
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid listing id",
    });
  }

  const parsed = createListingSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid listing data",
    });
  }

  const { title, description, categoryId, condition, price, location } =
    parsed.data;

  if (!ObjectId.isValid(categoryId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid category",
    });
  }

  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  const sellerId = new ObjectId(req.user.id);

  let listing: Record<string, unknown> | null;
  try {
    listing = await listingsCollection.findOne({
      _id: new ObjectId(id),
      sellerId,
    });
  } catch (err) {
    console.log("update listing by seller lookup error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to update listing",
    });
  }

  if (!listing) {
    return res.status(404).json({
      success: false,
      message: "Listing not found",
    });
  }

  if (listing.status === "sold") {
    return res.status(400).json({
      success: false,
      message: "Sold listings can no longer be edited",
    });
  }

  if (listing.reservedOrderId) {
    return res.status(409).json({
      success: false,
      message:
        "This listing has an order in progress and cannot be edited right now. Please try again once the order is completed or cancelled.",
    });
  }

  const currentImages = getListingImages(listing);
  const allowedImageSet = new Set(currentImages);

  let keptImages: string[] = currentImages;
  if (typeof req.body?.existingImages === "string") {
    try {
      const raw = JSON.parse(req.body.existingImages);
      if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string")) {
        throw new Error("not a string array");
      }
      keptImages = (raw as string[]).filter((url) => allowedImageSet.has(url));
    } catch {
      return res.status(400).json({
        success: false,
        message: "Invalid images selection",
      });
    }
  }

  if (keptImages.length + files.length === 0) {
    return res.status(400).json({
      success: false,
      message: "At least one image is required",
    });
  }

  if (keptImages.length + files.length > MAX_IMAGES) {
    return res.status(400).json({
      success: false,
      message: `You can upload at most ${MAX_IMAGES} images`,
    });
  }

  const category = await categoriesCollection.findOne({
    _id: new ObjectId(categoryId),
    isActive: { $ne: false },
  });

  if (!category) {
    return res.status(404).json({
      success: false,
      message: "Selected category was not found or is inactive",
    });
  }

  const uploadedPublicIds: string[] = [];

  try {
    const uploadedUrls = await Promise.all(
      files.map(async (file) => {
        const result = (await uploadToCloudinary(
          file,
        )) as CloudinaryUploadResult;
        uploadedPublicIds.push(result.public_id);
        return result.secure_url;
      }),
    );

    const nextImages = [...keptImages, ...uploadedUrls];
    const now = new Date();

    const updated = await listingsCollection.findOneAndUpdate(
      {
        _id: new ObjectId(id),
        sellerId,
        status: { $ne: "sold" },
        $or: [
          { reservedOrderId: { $exists: false } },
          { reservedOrderId: null },
        ],
      },
      {
        $set: {
          title,
          description,
          categoryId: new ObjectId(categoryId),
          condition,
          price,
          location,
          images: nextImages,
          status: "pending",
          isFeatured: false,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );

    if (!updated) {
      await Promise.allSettled(
        uploadedPublicIds.map((publicId) => deleteFromCloudinary(publicId)),
      );
      return res.status(409).json({
        success: false,
        message:
          "This listing can no longer be edited because its status changed or an order is in progress.",
      });
    }

    // Best-effort cleanup of images the seller removed.
    const keptSet = new Set(keptImages);
    const removedImages = currentImages.filter((url) => !keptSet.has(url));
    await Promise.allSettled(
      removedImages
        .map((url) => getPublicIdFromUrl(url))
        .filter((publicId): publicId is string => Boolean(publicId))
        .map((publicId) => deleteFromCloudinary(publicId)),
    );

    return res.send({
      success: true,
      message:
        "Listing updated successfully. It will be visible again after admin approval.",
      data: toSellerListing(
        updated as Record<string, unknown>,
        typeof category.name === "string" ? category.name : "Uncategorized",
      ),
    });
  } catch (err) {
    await Promise.allSettled(
      uploadedPublicIds.map((publicId) => deleteFromCloudinary(publicId)),
    );
    console.log("update listing by seller error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to update listing",
    });
  }
};

const getPublicIdFromUrl = (url: string): string | null => {
  const match = url.match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[a-z0-9]+)?$/i);
  return match ? match[1] : null;
};

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getQueryString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const getListingImages = (listing: Record<string, unknown>): string[] =>
  ((listing.images as ListingImage[] | undefined) ?? []).map((image) =>
    typeof image === "string" ? image : image.url,
  );

interface ListingMeta {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  active: number;
  sold: number;
  featured: number;
  filteredTotal: number;
}

/**
 * Admin listing browser. Supports `?q=` (title/description/location) and
 * `?status=` (`all` or a listing status). `meta` always reflects the whole
 * collection so dashboard stat cards stay stable while filtering.
 */
export const getAdminListings = async (req: Request, res: Response) => {
  try {
    const q = getQueryString(req.query.q);
    const rawStatus = getQueryString(req.query.status).toLowerCase();
    const status: ListingStatus | "all" = (
      LISTING_STATUSES as readonly string[]
    ).includes(rawStatus)
      ? (rawStatus as ListingStatus)
      : "all";

    const conditions: Record<string, unknown>[] = [];
    if (status !== "all") conditions.push({ status });
    if (q) {
      const regex = new RegExp(escapeRegex(q), "i");
      conditions.push({
        $or: [{ title: regex }, { description: regex }, { location: regex }],
      });
    }
    const filter =
      conditions.length === 0
        ? {}
        : conditions.length === 1
          ? conditions[0]
          : { $and: conditions };

    const [listings, total, pending, approved, rejected, active, sold, featured, filteredTotal] =
      await Promise.all([
        listingsCollection.find(filter).sort({ createdAt: -1 }).toArray(),
        listingsCollection.countDocuments(),
        listingsCollection.countDocuments({ status: "pending" }),
        listingsCollection.countDocuments({ status: "approved" }),
        listingsCollection.countDocuments({ status: "rejected" }),
        listingsCollection.countDocuments({ status: "active" }),
        listingsCollection.countDocuments({ status: "sold" }),
        listingsCollection.countDocuments({ isFeatured: true }),
        listingsCollection.countDocuments(filter),
      ]);

    const categoryIds = Array.from(
      new Set(listings.map((listing) => String(listing.categoryId))),
    )
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const sellerIds = Array.from(
      new Set(listings.map((listing) => String(listing.sellerId))),
    )
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const [categories, sellers] = await Promise.all([
      categoryIds.length > 0
        ? categoriesCollection
            .find({ _id: { $in: categoryIds } })
            .project<{ _id: ObjectId; name: string }>({ name: 1 })
            .toArray()
        : [],
      sellerIds.length > 0
        ? userCollection
            .find({ _id: { $in: sellerIds } })
            .project<{
              _id: ObjectId;
              name?: string;
              email?: string;
              businessName?: string;
            }>({ name: 1, email: 1, businessName: 1 })
            .toArray()
        : [],
    ]);

    const categoryNames = new Map(
      categories.map((category) => [String(category._id), category.name]),
    );
    const sellerMap = new Map(
      sellers.map((seller) => [
        String(seller._id),
        {
          name: seller.name ?? "Unknown seller",
          email: seller.email ?? "",
          businessName: seller.businessName ?? "",
        },
      ]),
    );

    const data = listings.map((listing) => {
      const seller = sellerMap.get(String(listing.sellerId));
      return {
        _id: String(listing._id),
        title: listing.title as string,
        description: listing.description as string,
        images: getListingImages(listing),
        price: listing.price as number,
        categoryId: String(listing.categoryId),
        categoryName:
          categoryNames.get(String(listing.categoryId)) ?? "Uncategorized",
        condition: listing.condition as string,
        location: listing.location as string,
        status: listing.status as string,
        isFeatured: Boolean(listing.isFeatured),
        views: typeof listing.views === "number" ? listing.views : 0,
        sellerId: String(listing.sellerId),
        sellerName: seller?.name ?? "Unknown seller",
        sellerEmail: seller?.email ?? "",
        sellerBusinessName: seller?.businessName ?? "",
        createdAt: listing.createdAt as Date,
        updatedAt: listing.updatedAt as Date,
      };
    });

    const meta: ListingMeta = {
      total,
      pending,
      approved,
      rejected,
      active,
      sold,
      featured,
      filteredTotal,
    };

    return res.send({
      success: true,
      message: "Listings retrieved successfully",
      data,
      meta,
    });
  } catch (err) {
    console.log("get admin listings error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve listings",
    });
  }
};

const updateListingSchema = z
  .object({
    status: z.enum(LISTING_STATUSES).optional(),
    isFeatured: z.boolean().optional(),
  })
  .refine((data) => data.status !== undefined || data.isFeatured !== undefined, {
    message: "Provide status or isFeatured to update",
  });

/** Admin update: change moderation status and/or toggle featured flag. */
export const updateListingByAdmin = async (req: Request, res: Response) => {
  const id = String(req.params.id ?? "");
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid listing id",
    });
  }

  const parsed = updateListingSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid listing data",
    });
  }

  const updates: { status?: ListingStatus; isFeatured?: boolean; updatedAt: Date } = {
    updatedAt: new Date(),
  };
  if (parsed.data.status !== undefined) updates.status = parsed.data.status;
  if (parsed.data.isFeatured !== undefined) {
    updates.isFeatured = parsed.data.isFeatured;
  }

  try {
    const updated = await listingsCollection.findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: updates },
      { returnDocument: "after" },
    );

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Listing not found",
      });
    }

    const message =
      parsed.data.status === "approved"
        ? "Listing approved successfully"
        : parsed.data.status === "rejected"
          ? "Listing rejected successfully"
          : parsed.data.isFeatured !== undefined
            ? updated.isFeatured
              ? "Listing marked as featured"
              : "Listing removed from featured"
            : "Listing updated successfully";

    return res.send({
      success: true,
      message,
      data: {
        ...updated,
        _id: String(updated._id),
        categoryId: String(updated.categoryId),
        sellerId: String(updated.sellerId),
        images: getListingImages(updated),
      },
    });
  } catch (err) {
    console.log("update listing by admin error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to update listing",
    });
  }
};

const LISTING_SORTS: Record<string, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { price: 1, createdAt: -1 },
  price_desc: { price: -1, createdAt: -1 },
  popular: { views: -1, createdAt: -1 },
};

const parsePositiveNumber = (value: unknown): number | null => {
  const raw = getQueryString(value);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

const DEFAULT_LISTINGS_PAGE_SIZE = 12;
const MAX_LISTINGS_PAGE_SIZE = 48;

/**
 * Public marketplace listing browse. Always restricts to approved/active
 * listings and performs every search, filter, sort, and pagination step in
 * MongoDB (never in the browser).
 */
export const getPublicListings = async (req: Request, res: Response) => {
  try {
    const q = getQueryString(req.query.q);
    const categoryId = getQueryString(req.query.categoryId);
    const categorySlug = getQueryString(req.query.categorySlug).toLowerCase();
    const rawCondition = getQueryString(req.query.condition).toLowerCase();
    const location = getQueryString(req.query.location);
    const rawMinPrice = getQueryString(req.query.minPrice);
    const rawMaxPrice = getQueryString(req.query.maxPrice);
    const rawSort = getQueryString(req.query.sort).toLowerCase();
    const sortKey = Object.hasOwn(LISTING_SORTS, rawSort)
      ? rawSort
      : "newest";

    const featuredParam = getQueryString(req.query.featured).toLowerCase();
    const featuredOnly = featuredParam === "true";

    const condition = (LISTING_CONDITIONS as readonly string[]).includes(
      rawCondition,
    )
      ? (rawCondition as (typeof LISTING_CONDITIONS)[number])
      : null;

    const minPrice = parsePositiveNumber(rawMinPrice);
    const maxPrice = parsePositiveNumber(rawMaxPrice);

    const rawPage = Number(getQueryString(req.query.page));
    const requestedPage =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const rawLimit = Number(getQueryString(req.query.limit));
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(Math.floor(rawLimit), MAX_LISTINGS_PAGE_SIZE)
        : DEFAULT_LISTINGS_PAGE_SIZE;

    const emptyResult = () =>
      res.send({
        success: true,
        message: "Listings retrieved successfully",
        data: [],
        total: 0,
        page: 1,
        totalPages: 0,
        limit,
      });

    // Hard visibility rule: only approved/active listings are ever public.
    const conditions: Record<string, unknown>[] = [
      { status: { $in: ["approved", "active"] } },
    ];

    if (featuredOnly) {
      conditions.push({ isFeatured: true });
    }
    if (q) {
      // Match by listing title/description OR by category name/slug, so a
      // search like "furniture" or "mobile phones" finds items whose titles do
      // not repeat the category word. Query is capped to keep regex cheap.
      const searchTerm = q.slice(0, 100);
      const regex = new RegExp(escapeRegex(searchTerm), "i");
      const slugRegex = new RegExp(
        escapeRegex(searchTerm).replace(/\s+/g, "[-\\s]+"),
        "i",
      );

      const matchedCategories = await categoriesCollection
        .find({
          isActive: { $ne: false },
          $or: [{ name: regex }, { slug: slugRegex }],
        })
        .project<{ _id: ObjectId }>({ _id: 1 })
        .toArray();

      const searchOr: Record<string, unknown>[] = [
        { title: regex },
        { description: regex },
      ];
      if (matchedCategories.length > 0) {
        searchOr.push({
          categoryId: { $in: matchedCategories.map((category) => category._id) },
        });
      }

      conditions.push({ $or: searchOr });
    }

    if (categoryId) {
      // A supplied filter must never be silently ignored: an invalid id
      // returns no listings instead of exposing the unfiltered catalogue.
      if (!ObjectId.isValid(categoryId)) {
        return emptyResult();
      }
      conditions.push({ categoryId: new ObjectId(categoryId) });
    }

    if (categorySlug) {
      const category = await categoriesCollection.findOne(
        { slug: categorySlug, isActive: { $ne: false } },
        { projection: { _id: 1 } },
      );

      if (!category) {
        return emptyResult();
      }

      conditions.push({ categoryId: category._id });
    }

    if (condition) {
      conditions.push({ condition });
    }

    if (location) {
      conditions.push({
        location: new RegExp(escapeRegex(location), "i"),
      });
    }
    

    if (minPrice !== null || maxPrice !== null) {
      const priceFilter: Record<string, number> = {};
      if (minPrice !== null) priceFilter.$gte = minPrice;
      if (maxPrice !== null) priceFilter.$lte = maxPrice;
      conditions.push({ price: priceFilter });
    }

    const filter = { $and: conditions };

    const total = await listingsCollection.countDocuments(filter);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const page =
      totalPages === 0 ? 1 : Math.min(Math.max(1, requestedPage), totalPages);

    const listings = await listingsCollection
      .find(filter)
      .sort(LISTING_SORTS[sortKey])
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();

    const categoryIds = Array.from(
      new Set(listings.map((listing) => String(listing.categoryId))),
    )
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const categories =
      categoryIds.length > 0
        ? await categoriesCollection
            .find({ _id: { $in: categoryIds } })
            .project<{ _id: ObjectId; name: string }>({ name: 1 })
            .toArray()
        : [];

    const categoryNames = new Map(
      categories.map((category) => [String(category._id), category.name]),
    );

    const data = listings.map((listing) => ({
      _id: String(listing._id),
      title: listing.title as string,
      description: listing.description as string,
      images: getListingImages(listing),
      price: listing.price as number,
      categoryId: String(listing.categoryId),
      categoryName:
        categoryNames.get(String(listing.categoryId)) ?? "Uncategorized",
      condition: listing.condition as string,
      location: listing.location as string,
      status: listing.status as string,
      isFeatured: Boolean(listing.isFeatured),
      views: typeof listing.views === "number" ? listing.views : 0,
      createdAt: listing.createdAt as Date,
    }));

    return res.send({
      success: true,
      message: "Listings retrieved successfully",
      data,
      total,
      page,
      totalPages,
      limit,
    });
  } catch (err) {
    console.log("get public listings error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve listings",
    });
  }
};

/**
 * Deletes a listing. Admins can delete any listing regardless of status;
 * sellers can delete only their own pending/rejected listings (ownership is
 * enforced in the query, so sellers can never touch another seller's data).
 */
export const deleteListing = async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized. Please sign in.",
    });
  }

  const id = String(req.params.id ?? "");
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid listing id",
    });
  }

  const isAdmin = req.user.role === "admin";

  try {
    const query: Record<string, unknown> = { _id: new ObjectId(id) };
    if (!isAdmin) {
      query.sellerId = new ObjectId(req.user.id);
    }

    const listing = await listingsCollection.findOne(query);

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: "Listing not found",
      });
    }

    if (
      !isAdmin &&
      listing.status !== "pending" &&
      listing.status !== "rejected"
    ) {
      return res.status(400).json({
        success: false,
        message: "Only pending or rejected listings can be deleted",
      });
    }

    await listingsCollection.deleteOne({ _id: listing._id });

    const images = getListingImages(listing);
    await Promise.allSettled(
      images
        .map((url) => getPublicIdFromUrl(url))
        .filter((publicId): publicId is string => Boolean(publicId))
        .map((publicId) => deleteFromCloudinary(publicId)),
    );

    return res.send({
      success: true,
      message: "Listing deleted successfully",
    });
  } catch (err) {
    console.log("delete listing error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to delete listing",
    });
  }
};


export const getSingleListings = async (req: Request, res: Response) => {
  const id = req.params.id;

  if (typeof id !== "string" || !ObjectId.isValid(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid listing id",
    });
  }

  // Only publicly visible listings are exposed here; pending, rejected and
  // sold listings must never leak through the unauthenticated detail route.
  // Every successful public read counts as a view.
  const result = await listingsCollection.findOneAndUpdate(
    {
      _id: new ObjectId(id),
      status: { $in: [...PUBLIC_LISTING_STATUSES] },
    },
    { $inc: { views: 1 } },
    { returnDocument: "after" },
  );

  if (!result) {
    return res.status(404).json({
      success: false,
      message: "Listing not found",
    });
  }

  const listing = result as Record<string, unknown>;

  const categoryIdStr = String(result.categoryId ?? "");
  const sellerIdStr = String(result.sellerId ?? "");
  const listingId = new ObjectId(id);

  const sellerObjectId = ObjectId.isValid(sellerIdStr)
    ? new ObjectId(sellerIdStr)
    : null;

  const [category, sellerDoc, listingRatingRows, sellerRatingRows] = await Promise.all([
    ObjectId.isValid(categoryIdStr)
      ? categoriesCollection.findOne(
          { _id: new ObjectId(categoryIdStr) },
          { projection: { name: 1 } },
        )
      : Promise.resolve(null),
    sellerObjectId
      ? userCollection.findOne(
          { _id: sellerObjectId },
          {
            projection: {
              name: 1,
              image: 1,
              createdAt: 1,
              businessName: 1,
              sellerStatus: 1,
            },
          },
        )
      : Promise.resolve(null),
    // Listing-level rating (shown for this item).
    reviewsCollection
      .aggregate([
        { $match: { listingId } },
        {
          $group: {
            _id: null,
            averageRating: { $avg: "$rating" },
            reviewCount: { $sum: 1 },
          },
        },
      ])
      .toArray(),
    // Seller-level rating (all reviews received across every listing).
    sellerObjectId
      ? reviewsCollection
          .aggregate([
            { $match: { sellerId: sellerObjectId } },
            {
              $group: {
                _id: null,
                averageRating: { $avg: "$rating" },
                reviewCount: { $sum: 1 },
              },
            },
          ])
          .toArray()
      : Promise.resolve([]),
  ]);

  const listingRatingStats = listingRatingRows[0] as
    | { averageRating?: unknown; reviewCount?: unknown }
    | undefined;
  const listingRating = Number(listingRatingStats?.averageRating ?? 0);
  const listingReviewCount = Number(listingRatingStats?.reviewCount ?? 0);

  const sellerRatingStats = sellerRatingRows[0] as
    | { averageRating?: unknown; reviewCount?: unknown }
    | undefined;
  const sellerRating = Number(sellerRatingStats?.averageRating ?? 0);
  const sellerReviewCount = Number(sellerRatingStats?.reviewCount ?? 0);

  const seller = sellerDoc
    ? {
        id: String(sellerDoc._id),
        name:
          typeof sellerDoc.name === "string" && sellerDoc.name.trim()
            ? sellerDoc.name
            : "BecheDaw Seller",
        avatar:
          typeof sellerDoc.image === "string" && sellerDoc.image.trim()
            ? sellerDoc.image
            : null,
        isVerified:
          String(sellerDoc.sellerStatus ?? "").toLowerCase() === "approved",
        rating: Number.isFinite(sellerRating)
          ? Math.round(sellerRating * 10) / 10
          : 0,
        reviewCount: Number.isFinite(sellerReviewCount)
          ? sellerReviewCount
          : 0,
        memberSince:
          sellerDoc.createdAt instanceof Date
            ? sellerDoc.createdAt.toISOString()
            : typeof sellerDoc.createdAt === "string"
              ? sellerDoc.createdAt
              : "",
      }
    : null;

  return res.send({
    success: true,
    message: "Listing retrieved successfully",
    data: {
      ...listing,
      _id: String(result._id),
      categoryId: categoryIdStr,
      sellerId: sellerIdStr,
      images: getListingImages(listing),
      categoryName:
        category && typeof category.name === "string"
          ? category.name
          : "Uncategorized",
      rating: Number.isFinite(listingRating)
        ? Math.round(listingRating * 10) / 10
        : 0,
      reviewCount: Number.isFinite(listingReviewCount)
        ? listingReviewCount
        : 0,
      seller,
    },
  });
};