import { Router } from "express";
import {
  getAdminTransactionsController,
  initPaymentController,
} from "./payment.controller.js";
import { requireAdmin, verifyAuth } from "../../middlewares/auth.middlewares.js";

const paymentRouter = Router();

paymentRouter.post("/init", verifyAuth, initPaymentController);
paymentRouter.get(
  "/admin",
  verifyAuth,
  requireAdmin,
  getAdminTransactionsController,
);

export default paymentRouter;
