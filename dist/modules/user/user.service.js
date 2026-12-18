import { ObjectId } from "mongodb";
import { userCollection } from "../../config/collections.js";
const SELLER_STATUSES = ["pending", "approved", "rejected"];
const getQueryString = (value) => {
    if (typeof value === "string")
        return value.trim();
    if (Array.isArray(value) && typeof value[0] === "string") {
        return value[0].trim();
    }
    return "";
};
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const getAllUser = async (req, res) => {
    try {
        const result = await userCollection.find().toArray();
        res.send({
            success: true,
            message: "All user retrive succesfull",
            data: result,
        });
    }
    catch (err) {
        console.log("get all user error", err);
        res
            .status(500)
            .send({ success: false, message: "Failed to retrieve users" });
    }
};
export const getUsers = async (req, res) => {
    try {
        const q = getQueryString(req.query.q);
        const status = getQueryString(req.query.status).toLowerCase();
        const conditions = [{ role: "user" }];
        if (status === "banned") {
            conditions.push({ isBanned: true });
        }
        else if (status === "active") {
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
        const query = conditions.length === 1 ? conditions[0] : { $and: conditions };
        const result = await userCollection.find(query).toArray();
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
    }
    catch (err) {
        console.log("get users error", err);
        return res.status(500).send({
            success: false,
            message: "Failed to retrieve users",
        });
    }
};
export const updateUser = async (req, res) => {
    try {
        const id = String(req.params.id ?? "");
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({
                success: false,
                message: "Invalid user id",
            });
        }
        const body = (req.body ?? {});
        const updates = {};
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
        const updatedUser = await userCollection.findOneAndUpdate({ _id: new ObjectId(id), role: "user" }, { $set: { ...updates, updatedAt: new Date() } }, { returnDocument: "after" });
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
    }
    catch (err) {
        console.log("update user error", err);
        return res.status(500).send({
            success: false,
            message: "Failed to update user",
        });
    }
};
export const updateSeller = async (req, res) => {
    try {
        const id = String(req.params.id ?? "");
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({
                success: false,
                message: "Invalid seller id",
            });
        }
        const body = (req.body ?? {});
        const updates = {};
        if (body.sellerStatus !== undefined) {
            if (typeof body.sellerStatus !== "string" ||
                !SELLER_STATUSES.includes(body.sellerStatus)) {
                return res.status(400).send({
                    success: false,
                    message: "sellerStatus must be pending, approved, or rejected",
                });
            }
            updates.sellerStatus = body.sellerStatus;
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
        const updatedSeller = await userCollection.findOneAndUpdate({ _id: new ObjectId(id), role: "seller" }, { $set: { ...updates, updatedAt: new Date() } }, { returnDocument: "after" });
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
    }
    catch (err) {
        console.log("update seller error", err);
        return res.status(500).send({
            success: false,
            message: "Failed to update seller",
        });
    }
};
export const getSeller = async (req, res) => {
    try {
        const q = getQueryString(req.query.q);
        const status = getQueryString(req.query.status).toLowerCase();
        const conditions = [{ role: "seller" }];
        if (status === "banned") {
            conditions.push({ isBanned: true });
        }
        else if (SELLER_STATUSES.includes(status)) {
            conditions.push({ sellerStatus: status });
        }
        if (q) {
            const regex = new RegExp(escapeRegex(q), "i");
            conditions.push({
                $or: [{ name: regex }, { email: regex }, { businessName: regex }],
            });
        }
        const query = conditions.length === 1 ? conditions[0] : { $and: conditions };
        const result = await userCollection.find(query).toArray();
        const [total, approved, pending, rejected, banned, flagged] = await Promise.all([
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
    }
    catch (err) {
        console.log("get sellers error", err);
        return res.status(500).send({
            success: false,
            message: "Failed to retrieve sellers",
        });
    }
};
