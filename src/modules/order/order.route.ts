import { Router } from "express";

import { verifyAuth } from "../../middlewares/auth.middlewares.js";
import {
  createOrder,
  getMyOrders,
  getOrderById,
  updateOrderStatus,
} from "./order.controller.js";

const orderRouter = Router();

orderRouter.post("/", verifyAuth, createOrder);
orderRouter.get("/my-orders", verifyAuth, getMyOrders);
orderRouter.get("/mine", verifyAuth, getMyOrders);
orderRouter.get("/:id", verifyAuth, getOrderById);
orderRouter.patch("/:id/status", verifyAuth, updateOrderStatus);

export default orderRouter;
