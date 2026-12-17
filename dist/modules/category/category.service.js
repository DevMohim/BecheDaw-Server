import { categoriesCollection } from "../../config/collections.js";
export const getCategories = async (_req, res) => {
    try {
        const categories = await categoriesCollection
            .find({ isActive: { $ne: false } })
            .sort({ name: 1 })
            .toArray();
        return res.send({
            success: true,
            message: "Categories retrieved successfully",
            data: categories,
        });
    }
    catch (err) {
        console.log("get categories error", err);
        return res.status(500).send({
            success: false,
            message: "Failed to retrieve categories",
        });
    }
};
