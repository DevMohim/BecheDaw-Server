import { Router } from "express";

import {
  requireAdmin,
  requireApprovedSeller,
  verifyAuth,
} from "../../middlewares/auth.middlewares.js";
import {
  getAdminOverview,
  getSellerOverview,
  getUserOverview,
} from "./dashboard.controller.js";

const dashboardRouter = Router();

dashboardRouter.get(
  "/seller/overview",
  verifyAuth,
  requireApprovedSeller,
  getSellerOverview,
);

dashboardRouter.get("/user/overview", verifyAuth, getUserOverview);

dashboardRouter.get(
  "/admin/overview",
  verifyAuth,
  requireAdmin,
  getAdminOverview,
);

export default dashboardRouter;
