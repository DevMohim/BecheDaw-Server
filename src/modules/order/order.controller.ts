import type { Request, Response } from "express";

import {
  createOrder as createOrderService,
  getAdminOrders as getAdminOrdersService,
  getMyOrders as getMyOrdersService,
  getSellerSales as getSellerSalesService,
  getOrderById as getOrderByIdService,
  updateOrderStatus as updateOrderStatusService,
  markOrderDelivered as markOrderDeliveredService,
} from "./order.service.js";

export const createOrder = async (req: Request, res: Response) => {
  const order = await createOrderService(req);

  return res.status(201).json({
    success: true,
    message: "Order created successfully",
    data: order,
  });
};

export const getMyOrders = async (req: Request, res: Response) => {
  const orders = await getMyOrdersService(req);

  return res.status(200).json({
    success: true,
    message: "Orders retrieved successfully",
    data: orders,
  });
};

export const getSellerSales = async (req: Request, res: Response) => {
  const result = await getSellerSalesService(req);

  return res.status(200).json({
    success: true,
    message: "Seller sales retrieved successfully",
    data: result,
  });
};

export const getOrderById = async (req: Request, res: Response) => {
  const order = await getOrderByIdService(req);

  return res.status(200).json({
    success: true,
    message: "Order retrieved successfully",
    data: order,
  });
};

export const getAdminOrders = async (req: Request, res: Response) => {
  const result = await getAdminOrdersService(req);

  return res.status(200).json({
    success: true,
    message: "Admin orders retrieved successfully",
    data: result,
  });
};

export const updateOrderStatus = async (req: Request, res: Response) => {
  const order = await updateOrderStatusService(req);

  return res.status(200).json({
    success: true,
    message: "Order status updated successfully",
    data: order,
  });
};

export const markOrderDelivered = async (req: Request, res: Response) => {
  const order = await markOrderDeliveredService(req);

  return res.status(200).json({
    success: true,
    message: "Order marked as delivered. You can now leave a review.",
    data: order,
  });
};
