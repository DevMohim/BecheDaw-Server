import { Router } from "express";
import uploadRouter from "../modules/upload/upload.route.js";
import userRouter from "../modules/user/user.route.js";
import categoryRouter from "../modules/category/category.route.js";
import listingRouter from "../modules/listing/listing.route.js";
import orderRouter from "../modules/order/order.route.js";
import paymentRouter from "../modules/payment/payment.route.js";
import dashboardRouter from "../modules/dashboard/dashboard.route.js";
import wishlistRouter from "../modules/wishLists/wishList.route.js";
import sellerApplicationRouter from "../modules/sellerApplication/sellerApplication.route.js";
import reviewRouter from "../modules/reviews/review.route.js";
import { chatRouter } from "../modules/chat/chat.route.js";

const apiRouter = Router();

apiRouter.use("/upload", uploadRouter);
apiRouter.use("/allUsers", userRouter);
apiRouter.use("/categories", categoryRouter);
apiRouter.use("/listings", listingRouter);
apiRouter.use("/orders", orderRouter);
apiRouter.use("/payments", paymentRouter);
apiRouter.use("/dashboard", dashboardRouter);
apiRouter.use("/wishlist", wishlistRouter);
apiRouter.use("/seller-applications", sellerApplicationRouter);
apiRouter.use("/reviews", reviewRouter);
apiRouter.use('/chat' , chatRouter)

export default apiRouter;
