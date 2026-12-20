import { Router } from "express";
import {
  getAdminTransactionsController,
  initPaymentController,
} from "./payment.controller.js";
import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";

const paymentRouter = Router();

paymentRouter.post(
  "/init",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  initPaymentController,
);


paymentRouter.get(
  "/admin",
  verifyToken,
  requiredRole("admin"),
  getAdminTransactionsController,
);

export default paymentRouter;
