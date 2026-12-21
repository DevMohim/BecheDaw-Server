import type { Request, Response } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";

import {
  categoriesCollection,
  listingsCollection,
} from "../../config/collections.js";

const PUBLIC_LISTING_STATUSES = ["approved", "active"] as const;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const categoryImageSchema = z
  .union([
    z.literal(""),
    z.string().trim().max(500, "Image URL is too long.").url("Image must be a valid URL."),
  ])
  .optional();

const createCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Category name must be at least 2 characters.")
    .max(60, "Category name must be 60 characters or fewer."),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(80, "Slug must be 80 characters or fewer.")
    .regex(
      SLUG_REGEX,
      "Slug can only contain lowercase letters, numbers, and single hyphens.",
    )
    .optional(),
  description: z
    .string()
    .trim()
    .max(300, "Description must be 300 characters or fewer.")
    .optional(),
  image: categoryImageSchema,
  isActive: z.boolean().optional(),
});

const updateCategorySchema = createCategorySchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required.",
  });

type CategoryInput = z.infer<typeof createCategorySchema>;

interface CategoryAggregationRow {
  _id: ObjectId | string;
  name?: unknown;
  slug?: unknown;
  description?: unknown;
  image?: unknown;
  isActive?: unknown;
  listingCount?: unknown;
  activeListingCount?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublicCategory {
  _id: string;
  name: string;
  slug: string;
  description: string;
  image: string | null;
  listingCount: number;
}

export interface AdminCategory extends PublicCategory {
  isActive: boolean;
  activeListingCount: number;
  createdAt: string;
  updatedAt: string;
}

const getQueryString = (value: unknown): string => {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].trim();
  }
  return "";
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const firstIssueMessage = (error: z.ZodError): string =>
  error.issues[0]?.message ?? "Invalid category data.";

const slugify = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-")
    .slice(0, 80);

const normalizeSlug = (value: string) => value.trim().toLowerCase();

const normalizeImage = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
};

const toNumeric = (value: unknown): number => {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : 0;
};

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
};

const toIdString = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof ObjectId) return value.toHexString();
  return "";
};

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

/**
 * Admin category list aggregation: counts every listing that references the
 * category (so deletion guards are accurate) alongside the active count.
 */
const adminCategoryAggregationPipeline = (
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
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            active: {
              $sum: {
                $cond: [
                  { $in: ["$status", PUBLIC_LISTING_STATUSES] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ],
      as: "listingStats",
    },
  },
  {
    $addFields: {
      listingCount: {
        $ifNull: [{ $arrayElemAt: ["$listingStats.total", 0] }, 0],
      },
      activeListingCount: {
        $ifNull: [{ $arrayElemAt: ["$listingStats.active", 0] }, 0],
      },
    },
  },
  {
    $project: {
      name: 1,
      slug: 1,
      description: 1,
      image: 1,
      isActive: 1,
      listingCount: 1,
      activeListingCount: 1,
      createdAt: 1,
      updatedAt: 1,
    },
  },
];

const toPublicCategory = (category: CategoryAggregationRow): PublicCategory => ({
  _id: toIdString(category._id),
  name: typeof category.name === "string" ? category.name : "Untitled category",
  slug: typeof category.slug === "string" ? category.slug : "",
  description:
    typeof category.description === "string" ? category.description : "",
  image:
    typeof category.image === "string" && category.image.trim()
      ? category.image
      : null,
  listingCount: toNumeric(category.listingCount),
});

const toAdminCategory = (category: CategoryAggregationRow): AdminCategory => ({
  ...toPublicCategory(category),
  isActive: category.isActive !== false,
  activeListingCount: toNumeric(category.activeListingCount),
  createdAt: toIsoString(category.createdAt),
  updatedAt: toIsoString(category.updatedAt),
});

async function findAdminCategoryById(
  categoryId: ObjectId,
): Promise<AdminCategory | null> {
  const [category] = await categoriesCollection
    .aggregate<CategoryAggregationRow>([
      ...adminCategoryAggregationPipeline({ _id: categoryId }),
      { $limit: 1 },
    ])
    .toArray();

  return category ? toAdminCategory(category) : null;
}

/**
 * Public category browse. Returns every active category with the number of
 * approved/active listings, computed by MongoDB rather than in the client.
 */
export const getCategories = async (_req: Request, res: Response) => {
  try {
    const categories = await categoriesCollection
      .aggregate<CategoryAggregationRow>([
        ...categoryAggregationPipeline({ isActive: { $ne: false } }),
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
        ...categoryAggregationPipeline({ isActive: { $ne: false }, slug }),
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

/**
 * Admin category browser. Returns active and inactive categories with total
 * and active listing counts so moderation cards can stay accurate while the
 * table is filtered by search query or status.
 */
export const getAdminCategories = async (req: Request, res: Response) => {
  try {
    const q = getQueryString(req.query.q).slice(0, 100);
    const rawStatus = getQueryString(req.query.status).toLowerCase();
    const status: "all" | "active" | "inactive" =
      rawStatus === "active" || rawStatus === "inactive" ? rawStatus : "all";

    const conditions: Document[] = [];
    if (status === "active") conditions.push({ isActive: true });
    if (status === "inactive") conditions.push({ isActive: { $ne: true } });

    if (q) {
      const regex = new RegExp(escapeRegex(q), "i");
      conditions.push({
        $or: [{ name: regex }, { slug: regex }, { description: regex }],
      });
    }

    const match =
      conditions.length === 0
        ? {}
        : conditions.length === 1
          ? conditions[0]
          : { $and: conditions };

    const [categories, total, active, inactive, totalListings] =
      await Promise.all([
        categoriesCollection
          .aggregate<CategoryAggregationRow>([
            ...adminCategoryAggregationPipeline(match),
            { $sort: { name: 1, _id: 1 } },
          ])
          .toArray(),
        categoriesCollection.countDocuments(),
        categoriesCollection.countDocuments({ isActive: true }),
        categoriesCollection.countDocuments({ isActive: { $ne: true } }),
        listingsCollection.countDocuments({
          categoryId: { $exists: true, $ne: null },
        }),
      ]);

    return res.send({
      success: true,
      message: "Admin categories retrieved successfully",
      data: categories.map(toAdminCategory),
      meta: {
        total,
        active,
        inactive,
        totalListings,
        filteredTotal: categories.length,
      },
    });
  } catch (err) {
    console.log("get admin categories error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to retrieve categories",
    });
  }
};

export const createCategory = async (req: Request, res: Response) => {
  try {
    const parsed = createCategorySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).send({
        success: false,
        message: firstIssueMessage(parsed.error),
      });
    }

    const input: CategoryInput = parsed.data;
    const name = input.name;
    const slug = input.slug?.trim() || slugify(name);

    if (!slug || !SLUG_REGEX.test(slug)) {
      return res.status(400).send({
        success: false,
        message:
          "Could not generate a valid slug from this name. Please enter a slug manually.",
      });
    }

    const [nameExists, slugExists] = await Promise.all([
      categoriesCollection.findOne({
        name: { $regex: new RegExp(`^${escapeRegex(name)}$`, "i") },
      }),
      categoriesCollection.findOne({ slug }),
    ]);

    if (nameExists) {
      return res.status(409).send({
        success: false,
        message: "A category with this name already exists.",
      });
    }

    if (slugExists) {
      return res.status(409).send({
        success: false,
        message: "A category with this slug already exists.",
      });
    }

    const now = new Date();
    const document = {
      name,
      slug,
      description: input.description ?? "",
      image: normalizeImage(input.image),
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };

    const result = await categoriesCollection.insertOne(document);
    const created = await findAdminCategoryById(result.insertedId);

    return res.status(201).send({
      success: true,
      message: "Category created successfully",
      data: created ?? {
        ...toAdminCategory({
          ...document,
          _id: result.insertedId,
          listingCount: 0,
          activeListingCount: 0,
        }),
      },
    });
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: unknown }).code === 11000
    ) {
      return res.status(409).send({
        success: false,
        message: "A category with this slug already exists.",
      });
    }

    console.log("create category error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to create category",
    });
  }
};

export const updateCategory = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id ?? "");
    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        success: false,
        message: "Invalid category id.",
      });
    }

    const parsed = updateCategorySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).send({
        success: false,
        message: firstIssueMessage(parsed.error),
      });
    }

    const categoryId = new ObjectId(id);
    const existing = await categoriesCollection.findOne({ _id: categoryId });
    if (!existing) {
      return res.status(404).send({
        success: false,
        message: "Category not found.",
      });
    }

    const input = parsed.data;
    const updates: Record<string, unknown> = {};

    if (input.name !== undefined) {
      const duplicate = await categoriesCollection.findOne({
        _id: { $ne: categoryId },
        name: { $regex: new RegExp(`^${escapeRegex(input.name)}$`, "i") },
      });
      if (duplicate) {
        return res.status(409).send({
          success: false,
          message: "A category with this name already exists.",
        });
      }
      updates.name = input.name;
    }

    if (input.slug !== undefined) {
      const slug = normalizeSlug(input.slug);
      const duplicate = await categoriesCollection.findOne({
        _id: { $ne: categoryId },
        slug,
      });
      if (duplicate) {
        return res.status(409).send({
          success: false,
          message: "A category with this slug already exists.",
        });
      }
      updates.slug = slug;
    }

    if (input.description !== undefined) {
      updates.description = input.description;
    }

    if (input.image !== undefined) {
      updates.image = normalizeImage(input.image);
    }

    if (input.isActive !== undefined) {
      updates.isActive = input.isActive;
    }

    updates.updatedAt = new Date();

    await categoriesCollection.updateOne(
      { _id: categoryId },
      { $set: updates },
    );

    const updated = await findAdminCategoryById(categoryId);

    return res.send({
      success: true,
      message: "Category updated successfully",
      data: updated,
    });
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: unknown }).code === 11000
    ) {
      return res.status(409).send({
        success: false,
        message: "A category with this slug already exists.",
      });
    }

    console.log("update category error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to update category",
    });
  }
};

export const deleteCategory = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id ?? "");
    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        success: false,
        message: "Invalid category id.",
      });
    }

    const categoryId = new ObjectId(id);
    const existing = await categoriesCollection.findOne({ _id: categoryId });
    if (!existing) {
      return res.status(404).send({
        success: false,
        message: "Category not found.",
      });
    }

    const listingCount = await listingsCollection.countDocuments({
      categoryId,
    });

    if (listingCount > 0) {
      return res.status(409).send({
        success: false,
        message: `This category has ${listingCount} ${
          listingCount === 1 ? "listing" : "listings"
        }. Deactivate it instead or reassign those listings first.`,
      });
    }

    await categoriesCollection.deleteOne({ _id: categoryId });

    return res.send({
      success: true,
      message: "Category deleted successfully",
    });
  } catch (err) {
    console.log("delete category error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to delete category",
    });
  }
};
