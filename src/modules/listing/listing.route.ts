import { Router } from "express";
import upload from "../../middlewares/upload.middlewares.js";
import {
  requireAdmin,
  requireApprovedSeller,
  verifyAuth,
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
listingRouter.get("/admin", verifyAuth, requireAdmin, getAdminListings);

// Seller's own listings
listingRouter.get("/mine", verifyAuth, requireApprovedSeller, getMyListings);

//get single listing
listingRouter.get('/:id' , getSingleListings)

// Admin moderation (approve/reject/feature)
listingRouter.patch("/:id", verifyAuth, requireAdmin, updateListingByAdmin);

// Admin can delete any listing; sellers only their own pending/rejected ones.
listingRouter.delete("/:id", verifyAuth, deleteListing);

listingRouter.post(
  "/",
  verifyAuth,
  requireApprovedSeller,
  upload.array("images", 5),
  createListing,
);

export default listingRouter;
