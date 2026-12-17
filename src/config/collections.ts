import { db } from "./db.js";

export const userCollection = db.collection("user");
export const categoriesCollection = db.collection("categories");
export const listingsCollection = db.collection("listings");
