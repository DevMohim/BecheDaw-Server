import { createOrder as createOrderService, getMyOrders as getMyOrdersService, getSellerSales as getSellerSalesService, getOrderById as getOrderByIdService, updateOrderStatus as updateOrderStatusService, } from "./order.service.js";
export const createOrder = async (req, res) => {
    const order = await createOrderService(req);
    return res.status(201).json({
        success: true,
        message: "Order created successfully",
        data: order,
    });
};
export const getMyOrders = async (req, res) => {
    const orders = await getMyOrdersService(req);
    return res.status(200).json({
        success: true,
        message: "Orders retrieved successfully",
        data: orders,
    });
};
export const getSellerSales = async (req, res) => {
    const result = await getSellerSalesService(req);
    return res.status(200).json({
        success: true,
        message: "Seller sales retrieved successfully",
        data: result,
    });
};
export const getOrderById = async (req, res) => {
    const order = await getOrderByIdService(req);
    return res.status(200).json({
        success: true,
        message: "Order retrieved successfully",
        data: order,
    });
};
export const updateOrderStatus = async (req, res) => {
    const order = await updateOrderStatusService(req);
    return res.status(200).json({
        success: true,
        message: "Order status updated successfully",
        data: order,
    });
};
