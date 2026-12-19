import { Router } from "express";

import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import {
  getAdminOverview,
  getSellerOverview,
  getUserOverview,
} from "./dashboard.controller.js";

const dashboardRouter = Router();

dashboardRouter.get(
  "/seller/overview",
  verifyToken,
  requiredRole("seller"),
  getSellerOverview,
);

dashboardRouter.get(
  "/user/overview",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  getUserOverview,
);

dashboardRouter.get(
  "/admin/overview",
  verifyToken,
  requiredRole("admin"),
  getAdminOverview,
);

export default dashboardRouter;
