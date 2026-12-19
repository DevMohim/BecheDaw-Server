import { Router } from "express";

import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import {
  getWishlistCountHandler,
  getWishlistHandler,
  toggleWishlistHandler,
} from "./wishList.controller.js";

const wishlistRouter = Router();

// Every wishlist route is scoped to the signed-in user.
wishlistRouter.use(verifyToken, requiredRole("user", "seller", "admin"));

// GET /api/v1/wishlist/count - Wishlist size for dashboard stats
wishlistRouter.get("/count", getWishlistCountHandler);

// GET /api/v1/wishlist - Fetch the current user's wishlisted listings
wishlistRouter.get("/", getWishlistHandler);

// PATCH /api/v1/wishlist/toggle/:listingId - Add/remove a listing
wishlistRouter.patch("/toggle/:listingId", toggleWishlistHandler);

export default wishlistRouter;
