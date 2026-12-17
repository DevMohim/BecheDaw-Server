import { ObjectId } from "mongodb";
import { z } from "zod";
import { categoriesCollection, listingsCollection, } from "../../config/collections.js";
import deleteFromCloudinary from "../../utils/delete-from-cloudinary.js";
import uploadToCloudinary from "../../utils/upload-to-cloudinary.js";
import { LISTING_CONDITIONS } from "./listing.type.js";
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
/**
 * Deletes one of the signed-in seller's own listings. Ownership is enforced
 * in the query (`sellerId` from the verified session), so sellers can never
 * delete another seller's listing. Only pending or rejected listings can be
 * removed — approved/active/sold ones are kept for order-history integrity.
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
        if (listing.status !== "pending" && listing.status !== "rejected") {
            return res.status(400).json({
                success: false,
                message: "Only pending or rejected listings can be deleted",
            });
        }
        await listingsCollection.deleteOne({
            _id: listing._id,
            sellerId: new ObjectId(req.user.id),
        });
        const images = (listing.images ?? []).map((image) => (typeof image === "string" ? image : image.url));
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
