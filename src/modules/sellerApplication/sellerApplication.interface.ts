import type { ObjectId } from "mongodb";

export const SELLER_APPLICATION_STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const;

export type SellerApplicationStatus =
  (typeof SELLER_APPLICATION_STATUSES)[number];

export interface SellerApplicationDoc {
  _id: ObjectId;
  userId: ObjectId;
  businessName: string;
  businessDescription: string;
  nidOrDocument: string;
  status: SellerApplicationStatus;
  reviewedBy?: ObjectId;
  reviewedAt?: Date;
  reviewNote?: string;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** Applicant-facing view of their own seller application. */
export interface MySellerApplication {
  applicationId: string;
  status: SellerApplicationStatus;
  businessName: string;
  businessDescription: string;
  nidOrDocument: string;
  submittedAt: string;
  reviewedAt: string;
  reviewNote: string;
  createdAt: string;
  updatedAt: string;
}

/** Admin-facing seller application row, enriched with the applicant. */
export interface AdminSellerApplication {
  applicationId: string;
  userId: string;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  applicantAddress: string;
  applicantImage: string | null;
  businessName: string;
  businessDescription: string;
  nidOrDocument: string;
  status: SellerApplicationStatus;
  submittedAt: string;
  reviewedAt: string;
  reviewNote: string;
  reviewedByName: string;
  reviewedByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSellerApplicationsSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export interface AdminSellerApplicationsResult {
  applications: AdminSellerApplication[];
  summary: AdminSellerApplicationsSummary;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface SellerApplicationReviewResult {
  applicationId: string;
  status: "approved" | "rejected";
}
