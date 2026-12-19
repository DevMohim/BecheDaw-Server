import type { ObjectId } from "mongodb";

export interface ReviewDoc {
  _id?: ObjectId;
  orderId: ObjectId;
  reviewerId: ObjectId;
  sellerId: ObjectId;
  listingId: ObjectId;
  rating: number;
  comment: string;
  createdAt: Date;
}

export interface ReviewItem {
  _id: string;
  orderId: string;
  listingId: string;
  listingTitle: string;
  listingImage: string | null;
  sellerId: string;
  sellerName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface ListingReviewItem {
  _id: string;
  reviewerName: string;
  reviewerImage: string | null;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface ListingReviewsResult {
  reviews: ListingReviewItem[];
  total: number;
  averageRating: number;
}

export interface AdminReviewItem extends ReviewItem {
  reviewerId: string;
  reviewerName: string;
  reviewerEmail: string;
  sellerBusinessName: string;
}

export interface AdminReviewsSummary {
  totalReviews: number;
  averageRating: number;
  rating1: number;
  rating2: number;
  rating3: number;
  rating4: number;
  rating5: number;
}

export interface AdminReviewsResult {
  reviews: AdminReviewItem[];
  summary: AdminReviewsSummary;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
