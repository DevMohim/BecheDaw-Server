import { Router } from "express";
import upload from "../../middlewares/upload.middlewares.js";
import { uploadImage } from "./upload.controller.js";

const uploadRouter = Router();

uploadRouter.post("/image", upload.single("image"), uploadImage);

export default uploadRouter;
