import { Router } from "express";

import {
  requireAdmin,
  verifyAuth,
} from "../../middlewares/auth.middlewares.js";
import {
  getAdminSellerApplicationsController,
  getMySellerApplicationController,
  reviewSellerApplicationController,
  submitSellerApplicationController,
} from "./sellerApplication.controller.js";

const sellerApplicationRouter = Router();

// Signed-in applicant routes
sellerApplicationRouter.get(
  "/me",
  verifyAuth,
  getMySellerApplicationController,
);
sellerApplicationRouter.post(
  "/",
  verifyAuth,
  submitSellerApplicationController,
);

// Admin review routes
sellerApplicationRouter.get(
  "/admin",
  verifyAuth,
  requireAdmin,
  getAdminSellerApplicationsController,
);
sellerApplicationRouter.patch(
  "/admin/:id",
  verifyAuth,
  requireAdmin,
  reviewSellerApplicationController,
);

export default sellerApplicationRouter;
