import { ObjectId } from "mongodb";
import { userCollection } from "../../config/collections.js";
const SELLER_STATUSES = ["pending", "approved", "rejected"];
export const getAllUser = async (req, res) => {
    const result = await userCollection.find().toArray();
    res.send({ success: true, message: "All user retrive succesfull", data: result });
};
export const getUsers = async (req, res) => {
    const query = {
        role: { $in: ["user"] },
    };
    const result = await userCollection.find(query).toArray();
    res.send({
        success: true,
        message: "Users retrive succesfull",
        data: result,
    });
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
    const query = {
        role: { $in: ["seller"] },
    };
    const result = await userCollection.find(query).toArray();
    res.send({
        success: true,
        message: "Sellers retrive succesfull",
        data: result,
    });
};
