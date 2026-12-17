import { Router } from "express";
import uploadRouter from "../modules/upload/upload.route.js";
import userRouter from "../modules/user/user.route.js";
import categoryRouter from "../modules/category/category.route.js";
import listingRouter from "../modules/listing/listing.route.js";

const apiRouter = Router();

apiRouter.use("/upload", uploadRouter);
apiRouter.use("/allUsers", userRouter);
apiRouter.use("/categories", categoryRouter);
apiRouter.use("/listings", listingRouter);

export default apiRouter;
