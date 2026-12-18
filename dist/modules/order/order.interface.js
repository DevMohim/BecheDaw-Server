export const ORDER_STATUSES = [
    "pending",
    "confirmed",
    "shipped",
    "delivered",
    "cancelled",
    "refunded",
];
export const ORDER_PAYMENT_STATUSES = [
    "unpaid",
    "paid",
    "failed",
    "refunded",
];
/** Flat delivery fee charged on every order (must match the checkout dialog). */
export const DELIVERY_FEE = 60;
/** Status changes a seller is allowed to make from the My Sales page. */
export const SELLER_ORDER_TRANSITIONS = {
    pending: ["confirmed", "cancelled"],
    confirmed: ["shipped"],
};
