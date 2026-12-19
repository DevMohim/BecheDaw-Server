import type { Request, Response } from "express";

import {
  getSellerOverview as getSellerOverviewService,
  getUserOverview as getUserOverviewService,
} from "./dashboard.service.js";

export const getSellerOverview = async (req: Request, res: Response) => {
  const overview = await getSellerOverviewService(req);

  return res.status(200).json({
    success: true,
    message: "Seller overview retrieved successfully",
    data: overview,
  });
};

export const getUserOverview = async (req: Request, res: Response) => {
  const overview = await getUserOverviewService(req);

  return res.status(200).json({
    success: true,
    message: "User overview retrieved successfully",
    data: overview,
  });
};
