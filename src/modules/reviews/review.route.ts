import { Router } from "express";

import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import {
  createReview,
  deleteReview,
  getAdminReviews,
  getListingReviews,
  getMyReviews,
} from "./review.controller.js";

const reviewRouter = Router();

// Signed-in buyers (any role) can review their own delivered orders.
reviewRouter.post("/", verifyToken, createReview);
reviewRouter.get("/mine", verifyToken, getMyReviews);

// Admin moderation must stay above the dynamic `/:id` route.
reviewRouter.get(
  "/admin",
  verifyToken,
  requiredRole("admin"),
  getAdminReviews,
);

// Public: reviews shown on the listing details page.
reviewRouter.get("/listing/:listingId", getListingReviews);

reviewRouter.delete("/:id", verifyToken, requiredRole("admin"), deleteReview);

export default reviewRouter;
