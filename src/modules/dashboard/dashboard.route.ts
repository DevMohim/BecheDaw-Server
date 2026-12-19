import { Router } from "express";

import {
  requireApprovedSeller,
  verifyAuth,
} from "../../middlewares/auth.middlewares.js";
import { getSellerOverview, getUserOverview } from "./dashboard.controller.js";

const dashboardRouter = Router();

dashboardRouter.get(
  "/seller/overview",
  verifyAuth,
  requireApprovedSeller,
  getSellerOverview,
);

dashboardRouter.get("/user/overview", verifyAuth, getUserOverview);

export default dashboardRouter;
