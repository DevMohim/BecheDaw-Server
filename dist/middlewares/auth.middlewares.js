import { ObjectId } from "mongodb";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../config/auth.js";
import { userCollection } from "../config/collections.js";
/**
 * Validates the BetterAuth session cookie and loads the matching user
 * document from MongoDB. Attaches `req.user` for downstream middlewares.
 */
export const verifyAuth = async (req, res, next) => {
    try {
        const session = await auth.api.getSession({
            headers: fromNodeHeaders(req.headers),
        });
        if (!session?.user) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized. Please sign in.",
            });
        }
        const userId = String(session.user.id);
        const filter = (ObjectId.isValid(userId)
            ? { $or: [{ _id: new ObjectId(userId) }, { _id: userId }] }
            : { _id: userId });
        const user = await userCollection.findOne(filter);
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
            role: String(user.role ?? "user"),
            sellerStatus: user.sellerStatus ? String(user.sellerStatus) : undefined,
        };
        return next();
    }
    catch (err) {
        console.log("verifyAuth error", err);
        return res.status(401).json({
            success: false,
            message: "Unauthorized. Invalid or expired session.",
        });
    }
};
/**
 * Must run after `verifyAuth`. Allows only approved, non-banned sellers.
 */
export const requireApprovedSeller = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized. Please sign in.",
        });
    }
    if (req.user.role !== "seller") {
        return res.status(403).json({
            success: false,
            message: "Only sellers can perform this action.",
        });
    }
    if (req.user.sellerStatus !== "approved") {
        return res.status(403).json({
            success: false,
            message: "Your seller account must be approved before you can list items.",
        });
    }
    return next();
};
/**
 * Must run after `verifyAuth`. Allows only admins.
 */
export const requireAdmin = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized. Please sign in.",
        });
    }
    if (req.user.role !== "admin") {
        return res.status(403).json({
            success: false,
            message: "Only admins can perform this action.",
        });
    }
    return next();
};
