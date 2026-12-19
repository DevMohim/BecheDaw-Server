import { Router } from "express";

import {
  requiredRole,
  verifyToken,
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
  verifyToken,
  requiredRole("user", "seller", "admin"),
  getMySellerApplicationController,
);
sellerApplicationRouter.post(
  "/",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  submitSellerApplicationController,
);

// Admin review routes
sellerApplicationRouter.get(
  "/admin",
  verifyToken,
  requiredRole("admin"),
  getAdminSellerApplicationsController,
);
sellerApplicationRouter.patch(
  "/admin/:id",
  verifyToken,
  requiredRole("admin"),
  reviewSellerApplicationController,
);

export default sellerApplicationRouter;
