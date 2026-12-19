import type { NextFunction, Request, Response } from "express";

import {
  getAdminSellerApplications,
  getMySellerApplication,
  reviewSellerApplication,
  submitSellerApplication,
} from "./sellerApplication.service.js";

export const getMySellerApplicationController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const application = await getMySellerApplication(req);

    return res.status(200).json({
      success: true,
      message: application
        ? "Seller application retrieved successfully"
        : "No seller application found",
      data: application,
    });
  } catch (error) {
    return next(error);
  }
};

export const submitSellerApplicationController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const application = await submitSellerApplication(req);

    return res.status(201).json({
      success: true,
      message: "Seller application submitted successfully",
      data: application,
    });
  } catch (error) {
    return next(error);
  }
};

export const getAdminSellerApplicationsController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await getAdminSellerApplications(req);

    return res.status(200).json({
      success: true,
      message: "Seller applications retrieved successfully",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const reviewSellerApplicationController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await reviewSellerApplication(req);

    return res.status(200).json({
      success: true,
      message:
        result.status === "approved"
          ? "Seller application approved. The applicant is now a seller."
          : "Seller application rejected.",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};
