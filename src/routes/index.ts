import { Router } from "express";
import uploadRouter from "../modules/upload/upload.route.js";
import userRouter from "../modules/user/user.route.js";

const apiRouter = Router();

apiRouter.use("/upload", uploadRouter);
apiRouter.use('/allUsers' , userRouter)

export default apiRouter;
