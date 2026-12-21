import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import {
  sellerApplicationsCollection,
  userCollection,
} from "../../config/collections.js";

const SELLER_STATUSES = ["pending", "approved", "rejected"] as const;

/** Never return credential/token fields from admin user listings. */
const SAFE_USER_PROJECTION = {
  password: 0,
  passwordHash: 0,
  resetPasswordToken: 0,
  resetToken: 0,
  emailVerificationToken: 0,
  verificationToken: 0,
} as const;

type SellerStatusValue = (typeof SELLER_STATUSES)[number];

interface ToggleWishlistBody {
  listingId?: string;
}

interface ToggleWishlistData {
  wishlist: string[];
  wishlistCount: number;
  isInWishlist: boolean;
}

const getQueryString = (value: unknown): string => {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].trim();
  }
  return "";
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const getAllUser = async (req: Request, res: Response) => {
  try {
    const result = await userCollection
      .find({}, { projection: SAFE_USER_PROJECTION })
      .toArray();
    res.send({
      success: true,
      message: "All user retrive succesfull",
      data: result,
    });
  } catch (err) {
    console.log("get all user error", err);
    res
      .status(500)
      .send({ success: false, message: "Failed to retrieve users" });
  }
};

export const getUsers = async (req: Request, res: Response) => {
  try {
    const q = getQueryString(req.query.q);
    const status = getQueryString(req.query.status).toLowerCase();

    const conditions: Record<string, unknown>[] = [{ role: "user" }];

    if (status === "banned") {
      conditions.push({ isBanned: true });
    } else if (status === "active") {
      conditions.push({ isBanned: { $ne: true } });
    }

    if (q) {
      const regex = new RegExp(escapeRegex(q), "i");
      conditions.push({
        $or: [
          { name: regex },
          { email: regex },
          { phone: regex },
          { address: regex },
        ],
      });
    }

    const query =
      conditions.length === 1 ? conditions[0] : { $and: conditions };

    const result = await userCollection
      .find(query, { projection: SAFE_USER_PROJECTION })
      .toArray();

    const [total, banned] = await Promise.all([
      userCollection.countDocuments({ role: "user" }),
      userCollection.countDocuments({ role: "user", isBanned: true }),
    ]);

    return res.send({
      success: true,
      message: "Users retrievied successfully",
      data: result,
      meta: {
        total,
        active: total - banned,
        banned,
        filteredTotal: result.length,
      },
    });
  } catch (err) {
    console.log("get users error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to retrieve users",
    });
  }
};

export const updateUser = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id ?? "");
    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        success: false,
        message: "Invalid user id",
      });
    }

    const body = (req.body ?? {}) as {
      isBanned?: unknown;
      promote?: unknown;
    };

    const updates: {
      isBanned?: boolean;
      role?: "seller";
      sellerStatus?: "pending";
    } = {};

    if (body.isBanned !== undefined) {
      if (typeof body.isBanned !== "boolean") {
        return res.status(400).send({
          success: false,
          message: "isBanned must be a boolean",
        });
      }
      updates.isBanned = body.isBanned;
    }

    if (body.promote !== undefined) {
      if (body.promote !== true) {
        return res.status(400).send({
          success: false,
          message: "promote must be true",
        });
      }
      updates.role = "seller";
      updates.sellerStatus = "pending";
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).send({
        success: false,
        message: "No valid fields provided to update",
      });
    }

    const updatedUser = await userCollection.findOneAndUpdate(
      { _id: new ObjectId(id), role: "user" },
      { $set: { ...updates, updatedAt: new Date() } },
      { returnDocument: "after", projection: SAFE_USER_PROJECTION },
    );

    if (!updatedUser) {
      return res.status(404).send({
        success: false,
        message: "User not found",
      });
    }

    const message = updates.role
      ? "User promoted to seller"
      : updates.isBanned
        ? "User banned"
        : "User unbanned";

    return res.send({
      success: true,
      message,
      data: updatedUser,
    });
  } catch (err) {
    console.log("update user error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to update user",
    });
  }
};

export const updateSeller = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id ?? "");
    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        success: false,
        message: "Invalid seller id",
      });
    }

    const body = (req.body ?? {}) as {
      sellerStatus?: unknown;
      isBanned?: unknown;
    };

    const updates: {
      sellerStatus?: SellerStatusValue;
      isBanned?: boolean;
      // Rejecting an approved seller demotes them back to a buyer account so
      // they can still sign in and submit a fresh seller application.
      role?: "user";
    } = {};

    if (body.sellerStatus !== undefined) {
      if (
        typeof body.sellerStatus !== "string" ||
        !SELLER_STATUSES.includes(body.sellerStatus as SellerStatusValue)
      ) {
        return res.status(400).send({
          success: false,
          message: "sellerStatus must be pending, approved, or rejected",
        });
      }
      updates.sellerStatus = body.sellerStatus as SellerStatusValue;
      if (updates.sellerStatus === "rejected") {
        updates.role = "user";
      }
    }

    if (body.isBanned !== undefined) {
      if (typeof body.isBanned !== "boolean") {
        return res.status(400).send({
          success: false,
          message: "isBanned must be a boolean",
        });
      }
      updates.isBanned = body.isBanned;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).send({
        success: false,
        message: "No valid fields provided to update",
      });
    }

    const updatedSeller = await userCollection.findOneAndUpdate(
      { _id: new ObjectId(id), role: "seller" },
      { $set: { ...updates, updatedAt: new Date() } },
      { returnDocument: "after", projection: SAFE_USER_PROJECTION },
    );

    if (!updatedSeller) {
      return res.status(404).send({
        success: false,
        message: "Seller not found",
      });
    }

    if (updates.sellerStatus === "rejected") {
      // Reopen the application cycle so the demoted user can reapply.
      await sellerApplicationsCollection.updateOne(
        { userId: new ObjectId(id) },
        {
          $set: { status: "rejected", updatedAt: new Date() },
          $unset: { reviewedBy: "", reviewedAt: "" },
        },
      );
    }

    return res.send({
      success: true,
      message: "Seller updated successfully",
      data: updatedSeller,
    });
  } catch (err) {
    console.log("update seller error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to update seller",
    });
  }
};

export const getSeller = async (req: Request, res: Response) => {
  try {
    const q = getQueryString(req.query.q);
    const status = getQueryString(req.query.status).toLowerCase();

    const conditions: Record<string, unknown>[] = [{ role: "seller" }];

    if (status === "banned") {
      conditions.push({ isBanned: true });
    } else if (SELLER_STATUSES.includes(status as SellerStatusValue)) {
      conditions.push({ sellerStatus: status });
    }

    if (q) {
      const regex = new RegExp(escapeRegex(q), "i");
      conditions.push({
        $or: [{ name: regex }, { email: regex }, { businessName: regex }],
      });
    }

    const query =
      conditions.length === 1 ? conditions[0] : { $and: conditions };

    const result = await userCollection
      .find(query, { projection: SAFE_USER_PROJECTION })
      .toArray();

    const [total, approved, pending, rejected, banned, flagged] =
      await Promise.all([
        userCollection.countDocuments({ role: "seller" }),
        userCollection.countDocuments({
          role: "seller",
          sellerStatus: "approved",
        }),
        userCollection.countDocuments({
          role: "seller",
          sellerStatus: "pending",
        }),
        userCollection.countDocuments({
          role: "seller",
          sellerStatus: "rejected",
        }),
        userCollection.countDocuments({ role: "seller", isBanned: true }),
        userCollection.countDocuments({
          role: "seller",
          $or: [{ sellerStatus: "rejected" }, { isBanned: true }],
        }),
      ]);

    return res.send({
      success: true,
      message: "Sellers retrieved successfully",
      data: result,
      meta: {
        total,
        approved,
        pending,
        rejected,
        banned,
        flagged,
        filteredTotal: result.length,
      },
    });
  } catch (err) {
    console.log("get sellers error", err);
    return res.status(500).send({
      success: false,
      message: "Failed to retrieve sellers",
    });
  }
};


