import type { Request, Response } from "express";

import {
  createReview as createReviewService,
  deleteReview as deleteReviewService,
  getAdminReviews as getAdminReviewsService,
  getListingReviews as getListingReviewsService,
  getMyReviews as getMyReviewsService,
} from "./review.service.js";

export const createReview = async (req: Request, res: Response) => {
  const review = await createReviewService(req);

  return res.status(201).json({
    success: true,
    message: "Review submitted successfully",
    data: review,
  });
};

export const getMyReviews = async (req: Request, res: Response) => {
  const result = await getMyReviewsService(req);

  return res.status(200).json({
    success: true,
    message: "Reviews retrieved successfully",
    data: result,
  });
};

export const getListingReviews = async (req: Request, res: Response) => {
  const result = await getListingReviewsService(req);

  return res.status(200).json({
    success: true,
    message: "Listing reviews retrieved successfully",
    data: result,
  });
};

export const getAdminReviews = async (req: Request, res: Response) => {
  const result = await getAdminReviewsService(req);

  return res.status(200).json({
    success: true,
    message: "Admin reviews retrieved successfully",
    data: result,
  });
};

export const deleteReview = async (req: Request, res: Response) => {
  const result = await deleteReviewService(req);

  return res.status(200).json({
    success: true,
    message: "Review deleted successfully",
    data: result,
  });
};
