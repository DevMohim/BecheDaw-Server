import type { OrderPaymentStatus, OrderStatus } from "../order/order.interface.js";

export interface SellerOverviewKpis {
  totalRevenue: number;
  activeListings: number;
  pendingOrders: number;
  totalSales: number;
}

export interface SellerSalesChartPoint {
  /** Stable bucket key: `YYYY-MM-DD` for daily, `YYYY-MM` for monthly. */
  key: string;
  /** Human-readable axis label, e.g. "12 Dec" or "Dec 2026". */
  label: string;
  revenue: number;
  orders: number;
}

export interface SellerOverviewSalesChart {
  daily: SellerSalesChartPoint[];
  monthly: SellerSalesChartPoint[];
}

export interface SellerOverviewRecentOrder {
  orderId: string;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  buyerId: string;
  buyerName: string;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  createdAt: string;
}

export interface SellerOverviewTopListing {
  listingId: string;
  title: string;
  image: string | null;
  price: number;
  status: string;
  views: number;
  createdAt: string;
}

export interface SellerOverviewData {
  kpis: SellerOverviewKpis;
  salesChart: SellerOverviewSalesChart;
  recentOrders: SellerOverviewRecentOrder[];
  topListings: SellerOverviewTopListing[];
}

export interface UserOverviewKpis {
  totalOrders: number;
  amountSpent: number;
  wishlistItems: number;
  reviewsWritten: number;
}

export interface UserOverviewRecentOrder {
  orderId: string;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  createdAt: string;
}

export interface UserOverviewData {
  kpis: UserOverviewKpis;
  recentOrders: UserOverviewRecentOrder[];
}

export interface AdminOverviewKpis {
  totalUsers: number;
  bannedUsers: number;
  totalSellers: number;
  approvedSellers: number;
  pendingSellers: number;
  totalListings: number;
  pendingListings: number;
  totalOrders: number;
  paidOrders: number;
  platformRevenue: number;
  totalCategories: number;
  activeCategories: number;
}

export interface AdminOverviewData {
  kpis: AdminOverviewKpis;
}
