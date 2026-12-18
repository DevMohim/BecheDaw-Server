import { Router } from "express";

import {
  requireApprovedSeller,
  verifyAuth,
} from "../../middlewares/auth.middlewares.js";
import {
  createOrder,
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
orderRouter.get("/:id", verifyAuth, getOrderById);
orderRouter.patch(
  "/:id/status",
  verifyAuth,
  requireApprovedSeller,
  updateOrderStatus,
);

export default orderRouter;
