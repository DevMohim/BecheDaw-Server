import { getSellerOverview as getSellerOverviewService } from "./dashboard.service.js";
export const getSellerOverview = async (req, res) => {
    const overview = await getSellerOverviewService(req);
    return res.status(200).json({
        success: true,
        message: "Seller overview retrieved successfully",
        data: overview,
    });
};
