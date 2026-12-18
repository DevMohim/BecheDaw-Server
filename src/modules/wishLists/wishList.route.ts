import { Router } from "express";
import { toggleWishlistHandler, getWishlistHandler } from "./wishList.controller.js";

const wishlistRouter = Router();

// PATCH /api/wishlist/toggle/:listingId - Toggle wishlist status
wishlistRouter.patch("/toggle/:listingId", toggleWishlistHandler);

// GET /api/wishlist - Fetch current user's wishlisted listings
wishlistRouter.get("/", getWishlistHandler);

export default wishlistRouter;
