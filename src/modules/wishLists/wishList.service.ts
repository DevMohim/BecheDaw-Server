import { ObjectId } from "mongodb";

import {
  categoriesCollection,
  listingsCollection,
  wishListsCollection,
} from "../../config/collections.js";

const WISHLISTABLE_STATUSES = ["approved", "active"] as const;

const getListingImages = (images: unknown): string[] => {
  if (!Array.isArray(images)) return [];

  return images
    .map((image) => {
      if (typeof image === "string") return image;
      if (image && typeof image === "object" && "url" in image) {
        const url = (image as { url?: unknown }).url;
        return typeof url === "string" ? url : "";
      }
      return "";
    })
    .filter((url) => url.length > 0);
};

type ToggleWishlistResult =
  | {
      success: true;
      wishlisted: boolean;
      wishlist: string[];
      count: number;
    }
  | { success: false; statusCode: number; message: string };

/**
 * Adds or removes a listing from the signed-in user's wishlist. The user id
 * always comes from the verified session (never the client payload), and
 * only public listings can be saved.
 */
export const toggleWishlist = async (
  userId: string,
  listingId: string,
): Promise<ToggleWishlistResult> => {
  if (!ObjectId.isValid(userId) || !ObjectId.isValid(listingId)) {
    return { success: false, statusCode: 400, message: "Invalid IDs" };
  }

  const userObjectId = new ObjectId(userId);
  const listingObjectId = new ObjectId(listingId);

  const listing = await listingsCollection.findOne(
    { _id: listingObjectId },
    { projection: { status: 1 } },
  );

  if (!listing) {
    return { success: false, statusCode: 404, message: "Listing not found" };
  }

  if (
    !(WISHLISTABLE_STATUSES as readonly string[]).includes(
      String(listing.status),
    )
  ) {
    return {
      success: false,
      statusCode: 400,
      message: "This listing is not available to save right now",
    };
  }

  const existing = await wishListsCollection.findOne({
    userId: userObjectId,
    listingId: listingObjectId,
  });

  let wishlisted: boolean;

  if (existing) {
    await wishListsCollection.deleteOne({ _id: existing._id });
    wishlisted = false;
  } else {
    try {
      await wishListsCollection.insertOne({
        userId: userObjectId,
        listingId: listingObjectId,
        createdAt: new Date(),
      });
      wishlisted = true;
    } catch (err) {
      // Another request may have inserted the same pair first (unique index).
      if ((err as { code?: number }).code === 11000) {
        wishlisted = true;
      } else {
        throw err;
      }
    }
  }

  const [docs, count] = await Promise.all([
    wishListsCollection
      .find({ userId: userObjectId })
      .sort({ createdAt: -1 })
      .project<{ listingId: ObjectId }>({ listingId: 1 })
      .toArray(),
    wishListsCollection.countDocuments({ userId: userObjectId }),
  ]);

  return {
    success: true,
    wishlisted,
    wishlist: docs.map((doc) => String(doc.listingId)),
    count,
  };
};

/**
 * Returns the signed-in user's wishlisted listings (newest saved first) with
 * public listing fields and the category name resolved for display.
 */
export const getWishlist = async (userId: string) => {
  if (!ObjectId.isValid(userId)) {
    return { success: false, message: "Invalid user ID" };
  }

  const userObjectId = new ObjectId(userId);

  const rows = await wishListsCollection
    .aggregate([
      { $match: { userId: userObjectId } },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: listingsCollection.collectionName,
          localField: "listingId",
          foreignField: "_id",
          as: "listing",
        },
      },
      { $unwind: "$listing" },
      // Saved listings that were sold, rejected or otherwise taken offline
      // must not stay visible in the wishlist.
      {
        $match: {
          "listing.status": { $in: [...WISHLISTABLE_STATUSES] },
        },
      },
      {
        $lookup: {
          from: categoriesCollection.collectionName,
          localField: "listing.categoryId",
          foreignField: "_id",
          as: "category",
        },
      },
      {
        $unwind: {
          path: "$category",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          _id: "$listing._id",
          title: "$listing.title",
          description: "$listing.description",
          images: "$listing.images",
          price: "$listing.price",
          categoryId: "$listing.categoryId",
          categoryName: { $ifNull: ["$category.name", "Uncategorized"] },
          condition: "$listing.condition",
          location: "$listing.location",
          status: "$listing.status",
          isFeatured: "$listing.isFeatured",
          views: "$listing.views",
          createdAt: "$listing.createdAt",
          updatedAt: "$listing.updatedAt",
          wishlistedAt: "$createdAt",
        },
      },
    ])
    .toArray();

  const data = rows.map((row) => ({
    _id: String(row._id),
    title: (row.title as string) ?? "",
    description: (row.description as string) ?? "",
    images: getListingImages(row.images),
    price: Number(row.price ?? 0),
    categoryId: String(row.categoryId ?? ""),
    categoryName: (row.categoryName as string) ?? "Uncategorized",
    condition: (row.condition as string) ?? "",
    location: (row.location as string) ?? "",
    status: (row.status as string) ?? "",
    isFeatured: Boolean(row.isFeatured),
    views: typeof row.views === "number" ? row.views : 0,
    createdAt: row.createdAt as Date,
    wishlistedAt: row.wishlistedAt as Date,
    isInWishlist: true,
  }));

  return {
    success: true,
    data,
    wishlist: data.map((listing) => listing._id),
    count: data.length,
  };
};

/** Lightweight wishlist size for dashboard stat cards. */
export const getWishlistCount = async (userId: string) => {
  if (!ObjectId.isValid(userId)) {
    return { success: false, count: 0, message: "Invalid user ID" };
  }

  const count = await wishListsCollection.countDocuments({
    userId: new ObjectId(userId),
  });

  return { success: true, count };
};
