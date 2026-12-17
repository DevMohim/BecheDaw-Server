import type { ObjectId } from "mongodb";

export const LISTING_CONDITIONS = [
  "new",
  "like-new",
  "used",
  "refurbished",
] as const;

export type ListingCondition = (typeof LISTING_CONDITIONS)[number];

export type ListingStatus = "pending" | "approved" | "rejected" | "sold" | "active";

export interface ListingDoc {
  _id?: ObjectId;
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: ObjectId;
  condition: ListingCondition;
  location: string;
  sellerId: ObjectId;
  status: ListingStatus;
  isFeatured: boolean;
  views: number;
  createdAt: Date;
  updatedAt: Date;
}
