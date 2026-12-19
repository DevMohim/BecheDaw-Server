import { Router } from "express";

import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import upload from "../../middlewares/upload.middlewares.js";
import { uploadImage } from "./upload.controller.js";

const uploadRouter = Router();

uploadRouter.post(
  "/image",
  verifyToken,
  requiredRole("user", "seller", "admin"),
  upload.single("image"),
  uploadImage,
);

export default uploadRouter;
