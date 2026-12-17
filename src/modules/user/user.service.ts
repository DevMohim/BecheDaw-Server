import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import { userCollection } from "../../config/collections.js";

const SELLER_STATUSES = ["pending", "approved", "rejected"] as const;
type SellerStatusValue = (typeof SELLER_STATUSES)[number];

export  const getAllUser =async (req: Request, res: Response) => {
   const result = await userCollection.find().toArray()
  res.send({ success: true, message: "All user retrive succesfull" , data:result });
};
export  const getUsers =async (req: Request, res: Response) => {
   const query = {
     role: { $in: ["user"] },
   };
   const result = await userCollection.find(query).toArray()
  res.send({
    success: true,
    message: "Users retrive succesfull",
    data: result,
  });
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
      { returnDocument: "after" },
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

    const updates: { sellerStatus?: SellerStatusValue; isBanned?: boolean } = {};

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
      { returnDocument: "after" },
    );

    if (!updatedSeller) {
      return res.status(404).send({
        success: false,
        message: "Seller not found",
      });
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

export  const getSeller =async (req: Request, res: Response) => {
   const query = {
     role: { $in: ["seller"] },
   };
   const result = await userCollection.find(query).toArray()
  res.send({
    success: true,
    message: "Sellers retrive succesfull",
    data: result,
  });
};
