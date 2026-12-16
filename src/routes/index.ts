import { Router } from "express";
import uploadRouter from "../modules/upload/upload.route.js";

const apiRouter = Router();

apiRouter.use("/upload", uploadRouter);

export default apiRouter;
