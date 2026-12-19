import { Router } from "express";

import {
  requireAdmin,
  requireApprovedSeller,
  verifyAuth,
} from "../../middlewares/auth.middlewares.js";
import {
  createOrder,
  getAdminOrders,
  getMyOrders,
  getSellerSales,
  getOrderById,
  updateOrderStatus,
} from "./order.controller.js";

const orderRouter = Router();

orderRouter.post("/", verifyAuth, createOrder);
orderRouter.get("/my-orders", verifyAuth, getMyOrders);
orderRouter.get("/mine", verifyAuth, getMyOrders);
orderRouter.get(
  "/seller-sales",
  verifyAuth,
  requireApprovedSeller,
  getSellerSales,
);
// Admin monitor must stay above the `/:id` route.
orderRouter.get("/admin", verifyAuth, requireAdmin, getAdminOrders);
orderRouter.get("/:id", verifyAuth, getOrderById);
orderRouter.patch(
  "/:id/status",
  verifyAuth,
  requireApprovedSeller,
  updateOrderStatus,
);

export default orderRouter;
