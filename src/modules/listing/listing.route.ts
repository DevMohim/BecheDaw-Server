import { Router } from "express";
import upload from "../../middlewares/upload.middlewares.js";
import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import {
  createListing,
  deleteListing,
  getAdminListings,
  getMyListings,
  getPublicListings,
  getSingleListings,
  updateListingByAdmin,
} from "./listing.service.js";

const listingRouter = Router();

// Public marketplace browse (approved/active listings only)
listingRouter.get("/", getPublicListings);

// Admin listing browser
listingRouter.get(
  "/admin",
  verifyToken,
  requiredRole("admin"),
  getAdminListings,
);

// Seller's own listings
listingRouter.get(
  "/mine",
  verifyToken,
  requiredRole("seller"),
  getMyListings,
);

//get single listing
listingRouter.get("/:id", getSingleListings);

// Admin moderation (approve/reject/feature)
listingRouter.patch(
  "/:id",
  verifyToken,
  requiredRole("admin"),
  updateListingByAdmin,
);

// Admin can delete any listing; approved sellers only their own pending/rejected ones.
listingRouter.delete(
  "/:id",
  verifyToken,
  requiredRole("admin", "seller"),
  deleteListing,
);

listingRouter.post(
  "/",
  verifyToken,
  requiredRole("seller"),
  upload.array("images", 5),
  createListing,
);

export default listingRouter;
