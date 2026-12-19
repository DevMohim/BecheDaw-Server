import { Request, Response } from "express";

import {
  getWishlist,
  getWishlistCount,
  toggleWishlist,
} from "./wishList.service.js";

export const toggleWishlistHandler = async (req: Request, res: Response) => {
  try {
    const { listingId } = req.params;
    const id = typeof listingId === "string" ? listingId : listingId?.[0];
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized. Please sign in.",
      });
    }

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Listing id is required.",
      });
    }

    const result = await toggleWishlist(userId, id);

    if (!result.success) {
      return res.status(result.statusCode).json({
        success: false,
        message: result.message,
      });
    }

    return res.json({
      success: true,
      message: result.wishlisted
        ? "Added to wishlist"
        : "Removed from wishlist",
      wishlisted: result.wishlisted,
      wishlist: result.wishlist,
      count: result.count,
    });
  } catch (err) {
    console.log("toggleWishlistHandler error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to toggle wishlist",
    });
  }
};

export const getWishlistHandler = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized. Please sign in.",
      });
    }

    const result = await getWishlist(userId);

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message,
      });
    }

    return res.json({
      success: true,
      message: "Wishlist retrieved successfully",
      data: result.data,
      wishlist: result.wishlist,
      count: result.count,
    });
  } catch (err) {
    console.log("getWishlistHandler error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve wishlist",
    });
  }
};

export const getWishlistCountHandler = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized. Please sign in.",
      });
    }

    const result = await getWishlistCount(userId);

    return res.json({
      success: true,
      count: result.count,
    });
  } catch (err) {
    console.log("getWishlistCountHandler error", err);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve wishlist count",
    });
  }
};
