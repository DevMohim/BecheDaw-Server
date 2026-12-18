import { ObjectId } from "mongodb";
import { z } from "zod";
import { categoriesCollection, listingsCollection, userCollection, } from "../../config/collections.js";
import deleteFromCloudinary from "../../utils/delete-from-cloudinary.js";
import uploadToCloudinary from "../../utils/upload-to-cloudinary.js";
import { LISTING_CONDITIONS, LISTING_STATUSES, } from "./listing.type.js";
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
export const createListing = async (req, res) => {
    const files = req.files ?? [];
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
    const { title, description, categoryId, condition, price, location } = parsed.data;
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
    const uploadedPublicIds = [];
    try {
        const images = await Promise.all(files.map(async (file) => {
            const result = (await uploadToCloudinary(file));
            uploadedPublicIds.push(result.public_id);
            return result.secure_url;
        }));
        const now = new Date();
        // Never trust client-sent sellerId, status, isFeatured or views.
        const listing = {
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
    }
    catch (err) {
        // Best-effort cleanup so failed creates don't leave orphaned uploads.
        await Promise.allSettled(uploadedPublicIds.map((publicId) => deleteFromCloudinary(publicId)));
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
export const getMyListings = async (req, res) => {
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
        const categoryIds = Array.from(new Set(listings.map((listing) => String(listing.categoryId))))
            .filter((id) => ObjectId.isValid(id))
            .map((id) => new ObjectId(id));
        const categories = categoryIds.length > 0
            ? await categoriesCollection
                .find({ _id: { $in: categoryIds } })
                .project({ name: 1 })
                .toArray()
            : [];
        const categoryNames = new Map(categories.map((category) => [String(category._id), category.name]));
        const data = listings.map((listing) => ({
            _id: String(listing._id),
            title: listing.title,
            description: listing.description,
            images: (listing.images ?? []).map((image) => (typeof image === "string" ? image : image.url)),
            price: listing.price,
            categoryId: String(listing.categoryId),
            categoryName: categoryNames.get(String(listing.categoryId)) ?? "Uncategorized",
            condition: listing.condition,
            location: listing.location,
            status: listing.status,
            isFeatured: Boolean(listing.isFeatured),
            views: typeof listing.views === "number" ? listing.views : 0,
            createdAt: listing.createdAt,
            updatedAt: listing.updatedAt,
        }));
        return res.send({
            success: true,
            message: "Listings retrieved successfully",
            data,
        });
    }
    catch (err) {
        console.log("get my listings error", err);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve listings",
        });
    }
};
const getPublicIdFromUrl = (url) => {
    const match = url.match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[a-z0-9]+)?$/i);
    return match ? match[1] : null;
};
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const getQueryString = (value) => typeof value === "string" ? value.trim() : "";
const getListingImages = (listing) => (listing.images ?? []).map((image) => typeof image === "string" ? image : image.url);
/**
 * Admin listing browser. Supports `?q=` (title/description/location) and
 * `?status=` (`all` or a listing status). `meta` always reflects the whole
 * collection so dashboard stat cards stay stable while filtering.
 */
export const getAdminListings = async (req, res) => {
    try {
        const q = getQueryString(req.query.q);
        const rawStatus = getQueryString(req.query.status).toLowerCase();
        const status = LISTING_STATUSES.includes(rawStatus)
            ? rawStatus
            : "all";
        const conditions = [];
        if (status !== "all")
            conditions.push({ status });
        if (q) {
            const regex = new RegExp(escapeRegex(q), "i");
            conditions.push({
                $or: [{ title: regex }, { description: regex }, { location: regex }],
            });
        }
        const filter = conditions.length === 0
            ? {}
            : conditions.length === 1
                ? conditions[0]
                : { $and: conditions };
        const [listings, total, pending, approved, rejected, active, sold, featured, filteredTotal] = await Promise.all([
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
        const categoryIds = Array.from(new Set(listings.map((listing) => String(listing.categoryId))))
            .filter((id) => ObjectId.isValid(id))
            .map((id) => new ObjectId(id));
        const sellerIds = Array.from(new Set(listings.map((listing) => String(listing.sellerId))))
            .filter((id) => ObjectId.isValid(id))
            .map((id) => new ObjectId(id));
        const [categories, sellers] = await Promise.all([
            categoryIds.length > 0
                ? categoriesCollection
                    .find({ _id: { $in: categoryIds } })
                    .project({ name: 1 })
                    .toArray()
                : [],
            sellerIds.length > 0
                ? userCollection
                    .find({ _id: { $in: sellerIds } })
                    .project({ name: 1, email: 1, businessName: 1 })
                    .toArray()
                : [],
        ]);
        const categoryNames = new Map(categories.map((category) => [String(category._id), category.name]));
        const sellerMap = new Map(sellers.map((seller) => [
            String(seller._id),
            {
                name: seller.name ?? "Unknown seller",
                email: seller.email ?? "",
                businessName: seller.businessName ?? "",
            },
        ]));
        const data = listings.map((listing) => {
            const seller = sellerMap.get(String(listing.sellerId));
            return {
                _id: String(listing._id),
                title: listing.title,
                description: listing.description,
                images: getListingImages(listing),
                price: listing.price,
                categoryId: String(listing.categoryId),
                categoryName: categoryNames.get(String(listing.categoryId)) ?? "Uncategorized",
                condition: listing.condition,
                location: listing.location,
                status: listing.status,
                isFeatured: Boolean(listing.isFeatured),
                views: typeof listing.views === "number" ? listing.views : 0,
                sellerId: String(listing.sellerId),
                sellerName: seller?.name ?? "Unknown seller",
                sellerEmail: seller?.email ?? "",
                sellerBusinessName: seller?.businessName ?? "",
                createdAt: listing.createdAt,
                updatedAt: listing.updatedAt,
            };
        });
        const meta = {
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
    }
    catch (err) {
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
export const updateListingByAdmin = async (req, res) => {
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
    const updates = {
        updatedAt: new Date(),
    };
    if (parsed.data.status !== undefined)
        updates.status = parsed.data.status;
    if (parsed.data.isFeatured !== undefined) {
        updates.isFeatured = parsed.data.isFeatured;
    }
    try {
        const updated = await listingsCollection.findOneAndUpdate({ _id: new ObjectId(id) }, { $set: updates }, { returnDocument: "after" });
        if (!updated) {
            return res.status(404).json({
                success: false,
                message: "Listing not found",
            });
        }
        const message = parsed.data.status === "approved"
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
    }
    catch (err) {
        console.log("update listing by admin error", err);
        return res.status(500).json({
            success: false,
            message: "Failed to update listing",
        });
    }
};
const LISTING_SORTS = {
    newest: { createdAt: -1, _id: -1 },
    price_asc: { price: 1, createdAt: -1 },
    price_desc: { price: -1, createdAt: -1 },
    popular: { views: -1, createdAt: -1 },
};
const parsePositiveNumber = (value) => {
    const raw = getQueryString(value);
    if (!raw)
        return null;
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
export const getPublicListings = async (req, res) => {
    try {
        const q = getQueryString(req.query.q);
        const categoryId = getQueryString(req.query.categoryId);
        const categorySlug = getQueryString(req.query.categorySlug).toLowerCase();
        const rawCondition = getQueryString(req.query.condition).toLowerCase();
        const location = getQueryString(req.query.location);
        const rawMinPrice = getQueryString(req.query.minPrice);
        const rawMaxPrice = getQueryString(req.query.maxPrice);
        const rawSort = getQueryString(req.query.sort).toLowerCase();
        const sortKey = rawSort in LISTING_SORTS ? rawSort : "newest";
        const condition = LISTING_CONDITIONS.includes(rawCondition)
            ? rawCondition
            : null;
        const minPrice = parsePositiveNumber(rawMinPrice);
        const maxPrice = parsePositiveNumber(rawMaxPrice);
        const rawPage = Number(getQueryString(req.query.page));
        const requestedPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
        const rawLimit = Number(getQueryString(req.query.limit));
        const limit = Number.isFinite(rawLimit) && rawLimit >= 1
            ? Math.min(Math.floor(rawLimit), MAX_LISTINGS_PAGE_SIZE)
            : DEFAULT_LISTINGS_PAGE_SIZE;
        const emptyResult = () => res.send({
            success: true,
            message: "Listings retrieved successfully",
            data: [],
            total: 0,
            page: 1,
            totalPages: 0,
            limit,
        });
        // Hard visibility rule: only approved/active listings are ever public.
        const conditions = [
            { status: { $in: ["approved", "active"] } },
        ];
        if (q) {
            const regex = new RegExp(escapeRegex(q), "i");
            conditions.push({ $or: [{ title: regex }, { description: regex }] });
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
            const category = await categoriesCollection.findOne({ slug: categorySlug, isActive: true }, { projection: { _id: 1 } });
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
            const priceFilter = {};
            if (minPrice !== null)
                priceFilter.$gte = minPrice;
            if (maxPrice !== null)
                priceFilter.$lte = maxPrice;
            conditions.push({ price: priceFilter });
        }
        const filter = { $and: conditions };
        const total = await listingsCollection.countDocuments(filter);
        const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
        const page = totalPages === 0 ? 1 : Math.min(Math.max(1, requestedPage), totalPages);
        const listings = await listingsCollection
            .find(filter)
            .sort(LISTING_SORTS[sortKey])
            .skip((page - 1) * limit)
            .limit(limit)
            .toArray();
        const categoryIds = Array.from(new Set(listings.map((listing) => String(listing.categoryId))))
            .filter((id) => ObjectId.isValid(id))
            .map((id) => new ObjectId(id));
        const categories = categoryIds.length > 0
            ? await categoriesCollection
                .find({ _id: { $in: categoryIds } })
                .project({ name: 1 })
                .toArray()
            : [];
        const categoryNames = new Map(categories.map((category) => [String(category._id), category.name]));
        const data = listings.map((listing) => ({
            _id: String(listing._id),
            title: listing.title,
            description: listing.description,
            images: getListingImages(listing),
            price: listing.price,
            categoryId: String(listing.categoryId),
            categoryName: categoryNames.get(String(listing.categoryId)) ?? "Uncategorized",
            condition: listing.condition,
            location: listing.location,
            status: listing.status,
            isFeatured: Boolean(listing.isFeatured),
            views: typeof listing.views === "number" ? listing.views : 0,
            createdAt: listing.createdAt,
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
    }
    catch (err) {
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
export const deleteListing = async (req, res) => {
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
        const query = { _id: new ObjectId(id) };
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
        if (!isAdmin &&
            listing.status !== "pending" &&
            listing.status !== "rejected") {
            return res.status(400).json({
                success: false,
                message: "Only pending or rejected listings can be deleted",
            });
        }
        await listingsCollection.deleteOne({ _id: listing._id });
        const images = getListingImages(listing);
        await Promise.allSettled(images
            .map((url) => getPublicIdFromUrl(url))
            .filter((publicId) => Boolean(publicId))
            .map((publicId) => deleteFromCloudinary(publicId)));
        return res.send({
            success: true,
            message: "Listing deleted successfully",
        });
    }
    catch (err) {
        console.log("delete listing error", err);
        return res.status(500).json({
            success: false,
            message: "Failed to delete listing",
        });
    }
};
export const getSingleListings = async (req, res) => {
    const id = req.params.id;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid listing id",
        });
    }
    const result = await listingsCollection.findOne({
        _id: new ObjectId(id),
    });
    if (!result) {
        return res.status(404).json({
            success: false,
            message: "Listing not found",
        });
    }
    return res.send({
        success: true,
        message: "Listing retrieved successfully",
        data: result,
    });
};
