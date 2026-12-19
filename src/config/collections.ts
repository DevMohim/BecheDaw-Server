import { db } from "./db.js";

export const userCollection = db.collection("user");
export const categoriesCollection = db.collection("categories");
export const listingsCollection = db.collection("listings");
export const ordersCollection = db.collection("orders");
export const paymentsCollection = db.collection("payments");
export const wishListsCollection = db.collection('wishLists')
export const reviewsCollection = db.collection("reviews");
export const sellerApplicationsCollection = db.collection("sellerApplications");
