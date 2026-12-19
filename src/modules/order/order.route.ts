import { Router } from "express";

import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import {
  createOrder,
  getAdminOrders,
  getMyOrders,
  getSellerSales,
  getOrderById,
  updateOrderStatus,
  markOrderDelivered,
} from "./order.controller.js";

const orderRouter = Router();

orderRouter.post(
  "/",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  createOrder,
);
orderRouter.get(
  "/my-orders",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  getMyOrders,
);
orderRouter.get(
  "/mine",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  getMyOrders,
);
orderRouter.get(
  "/seller-sales",
  verifyToken,
  requiredRole("seller"),
  getSellerSales,
);
// Admin monitor must stay above the `/:id` route.
orderRouter.get(
  "/admin",
  verifyToken,
  requiredRole("admin"),
  getAdminOrders,
);
orderRouter.get(
  "/:id",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  getOrderById,
);
orderRouter.patch(
  "/:id/status",
  verifyToken,
  requiredRole("seller"),
  updateOrderStatus,
);
orderRouter.patch(
  "/:id/deliver",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  markOrderDelivered,
);

export default orderRouter;
