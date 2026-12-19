import type { NextFunction, Request, Response } from "express";
import { ObjectId, type Document, type Filter } from "mongodb";

import { auth } from "../config/auth.js";
import { userCollection } from "../config/collections.js";
import type { AppRole } from "../types/express.js";

const VALID_ROLES: readonly AppRole[] = ["user", "seller", "admin"];

function normalizeRole(value: unknown): AppRole {
  const role = String(value ?? "user");
  return (VALID_ROLES as readonly string[]).includes(role)
    ? (role as AppRole)
    : "user";
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string") return null;

  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

/**
 * Verifies a Better Auth JWT from the `Authorization: Bearer <token>` header
 * and loads the fresh user document from MongoDB. Attaches `req.user` for
 * downstream role checks. Role/status values always come from the database,
 * never from token claims.
 */
export const verifyToken = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const token = getBearerToken(req);

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized. Missing or malformed bearer token.",
    });
  }

  try {
    const result = await auth.api.verifyJWT({
      body: { token },
    });
    const payload = result?.payload;

    if (!payload?.sub) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized. Invalid or expired token.",
      });
    }

    const userId = String(payload.sub);
    const filter = (
      ObjectId.isValid(userId)
        ? { $or: [{ _id: new ObjectId(userId) }, { _id: userId }] }
        : { _id: userId }
    ) as Filter<Document>;

    const user = await userCollection.findOne(filter, {
      projection: {
        _id: 1,
        role: 1,
        sellerStatus: 1,
        isBanned: 1,
      },
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized. User account not found.",
      });
    }

    if (user.isBanned === true) {
      return res.status(403).json({
        success: false,
        message: "Your account has been banned. Please contact support.",
      });
    }

    req.user = {
      id: String(user._id),
      role: normalizeRole(user.role),
      sellerStatus: user.sellerStatus ? String(user.sellerStatus) : undefined,
      isBanned: user.isBanned === true,
    };

    return next();
  } catch (err) {
    console.log("verifyToken error", err);
    return res.status(401).json({
      success: false,
      message: "Unauthorized. Invalid or expired token.",
    });
  }
};

/**
 * Must run after `verifyToken`. Allows only the listed roles. Routes that
 * allow the seller role also require the seller account to be approved.
 */
export const requiredRole =
  (...roles: AppRole[]) =>
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized. Please sign in.",
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Forbidden. You do not have permission to perform this action.",
      });
    }

    if (
      req.user.role === "seller" &&
      roles.includes("seller") &&
      req.user.sellerStatus !== "approved"
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Your seller account must be approved before you can perform this action.",
      });
    }

    return next();
  };

export const authorizeRoles = requiredRole;

/** Backward-compatible aliases for existing route imports. */
export const verifyAuth = verifyToken;
export const requireAdmin = requiredRole("admin");
export const requireApprovedSeller = requiredRole("seller");
