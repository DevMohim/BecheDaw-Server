import { Router } from "express";
import { initPaymentController } from "./payment.controller.js";
import { verifyAuth } from "../../middlewares/auth.middlewares.js";

const paymentRouter = Router();

paymentRouter.post("/init", verifyAuth, initPaymentController);

export default paymentRouter;
