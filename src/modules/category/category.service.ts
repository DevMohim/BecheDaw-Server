import type { Request, Response } from "express";
import type { Document, ObjectId } from "mongodb";

import {
  categoriesCollection,
  listingsCollection,
} from "../../config/collections.js";

const PUBLIC_LISTING_STATUSES = ["approved", "active"] as const;

interface CategoryAggregationRow {
  _id: ObjectId;
  name?: unknown;
  slug?: unknown;
  description?: unknown;
  image?: unknown;
  listingCount?: unknown;
}

export interface PublicCategory {
  _id: string;
  name: string;
  slug: string;
  description: string;
  image: string | null;
  listingCount: number;
}

const categoryAggregationPipeline = (
  match: Document,
): Document[] => [
  { $match: match },
  {
    $lookup: {
      from: listingsCollection.collectionName,
      let: { categoryId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$categoryId", "$$categoryId"] },
            status: { $in: PUBLIC_LISTING_STATUSES },
          },
        },
        { $count: "count" },
      ],
      as: "listingStats",
    },
  },
  {
    $addFields: {
      listingCount: {
        $ifNull: [{ $arrayElemAt: ["$listingStats.count", 0] }, 0],
      },
    },
  },
  {
    $project: {
      name: 1,
      slug: 1,
      description: 1,
      image: 1,
      listingCount: 1,
    },
  },
];

const toPublicCategory = (category: CategoryAggregationRow): PublicCategory => ({
  _id: category._id.toString(),
  name: typeof category.name === "string" ? category.name : "Untitled category",
  slug: typeof category.slug === "string" ? category.slug : "",
  description:
    typeof category.description === "string" ? category.description : "",
  image:
    typeof category.image === "string" && category.image.trim()
      ? category.image
      : null,
  listingCount:
    typeof category.listingCount === "number" ? category.listingCount : 0,
});

const normalizeSlug = (value: string) => value.trim().toLowerCase();

/**
 * Public category browse. Returns every active category with the number of
 * approved/active listings, computed by MongoDB rather than in the client.
 */
export const getCategories = async (_req: Request, res: Response) => {
  try {
    const categories = await categoriesCollection
      .aggregate<CategoryAggregationRow>([
        ...categoryAggregationPipeline({ isActive: true }),
        { $sort: { name: 1, _id: 1 } },
      ])
      .toArray();

    return res.send({
      success: true,
      message: "Categories retrieved successfully",
      data: categories.map(toPublicCategory),
    });
  } catch (err) {
    console.log("get categories error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to retrieve categories",
    });
  }
};

/**
 * Public category detail by slug. Inactive or missing categories are treated
 * as not found so they never expose a browsable category page.
 */
export const getCategoryBySlug = async (req: Request, res: Response) => {
  const slug = normalizeSlug(String(req.params.slug ?? ""));

  if (!slug) {
    return res.status(404).send({
      success: false,
      message: "Category not found",
    });
  }

  try {
    const [category] = await categoriesCollection
      .aggregate<CategoryAggregationRow>([
        ...categoryAggregationPipeline({ isActive: true, slug }),
        { $limit: 1 },
      ])
      .toArray();

    if (!category) {
      return res.status(404).send({
        success: false,
        message: "Category not found",
      });
    }

    return res.send({
      success: true,
      message: "Category retrieved successfully",
      data: toPublicCategory(category),
    });
  } catch (err) {
    console.log("get category by slug error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to retrieve category",
    });
  }
};
