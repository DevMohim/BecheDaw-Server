import { Router } from "express";
import upload from "../../middlewares/upload.middlewares.js";
import {
  requireApprovedSeller,
  verifyAuth,
} from "../../middlewares/auth.middlewares.js";
import { createListing, deleteListing, getMyListings } from "./listing.service.js";

const listingRouter = Router();

listingRouter.get(
  "/mine",
  verifyAuth,
  requireApprovedSeller,
  getMyListings,
);

listingRouter.delete(
  "/:id",
  verifyAuth,
  requireApprovedSeller,
  deleteListing,
);

listingRouter.post(
  "/",
  verifyAuth,
  requireApprovedSeller,
  upload.array("images", 5),
  createListing,
);

export default listingRouter;
