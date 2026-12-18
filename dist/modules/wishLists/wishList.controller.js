import { toggleWishlist, getWishlist } from "./wishList.service.js";
export const toggleWishlistHandler = async (req, res) => {
    try {
        const { listingId } = req.params;
        // listingId could be string | string[] from params, ensure it's a string
        const id = typeof listingId === "string" ? listingId : listingId[0];
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized. User not found.",
            });
        }
        const result = await toggleWishlist(userId, id);
        if (!result.success) {
            return res.status(400).json({
                success: false,
                message: result.message,
            });
        }
        return res.json({
            success: true,
            wishlisted: result.wishlisted,
            wishlist: result.wishlist,
        });
    }
    catch (err) {
        console.log("toggleWishlistHandler error", err);
        return res.status(500).json({
            success: false,
            message: "Failed to toggle wishlist",
        });
    }
};
export const getWishlistHandler = async (req, res) => {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized. User not found.",
            });
        }
        const result = await getWishlist(userId);
        return res.json({
            success: result.success,
            wishlist: result.wishlist,
        });
    }
    catch (err) {
        console.log("getWishlistHandler error", err);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve wishlist",
        });
    }
};
