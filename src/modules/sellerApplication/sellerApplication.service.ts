import type { Request } from "express";
import { ObjectId, type Document } from "mongodb";

import {
  sellerApplicationsCollection,
  userCollection,
} from "../../config/collections.js";
import AppError from "../../errors/appError.js";
import {
  SELLER_APPLICATION_STATUSES,
  type AdminSellerApplication,
  type AdminSellerApplicationsResult,
  type AdminSellerApplicationsSummary,
  type MySellerApplication,
  type SellerApplicationDoc,
  type SellerApplicationReviewResult,
  type SellerApplicationStatus,
} from "./sellerApplication.interface.js";

const EMPTY_ADMIN_SUMMARY: AdminSellerApplicationsSummary = {
  total: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
};

interface ParsedApplicationInput {
  businessName: string;
  businessDescription: string;
  nidOrDocument: string;
}

interface RawAdminApplication {
  _id?: unknown;
  userId?: unknown;
  businessName?: unknown;
  businessDescription?: unknown;
  nidOrDocument?: unknown;
  status?: unknown;
  submittedAt?: unknown;
  reviewedAt?: unknown;
  reviewNote?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  userDoc?: {
    name?: unknown;
    email?: unknown;
    phone?: unknown;
    address?: unknown;
    image?: unknown;
  } | null;
  reviewerDoc?: {
    name?: unknown;
    email?: unknown;
  } | null;
}

interface RawAdminSummary {
  total?: unknown;
  pending?: unknown;
  approved?: unknown;
  rejected?: unknown;
}

const getQueryString = (value: unknown): string => {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].trim();
  }
  return "";
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toObjectId = (value: unknown): ObjectId | null => {
  const raw =
    typeof value === "string"
      ? value
      : value instanceof ObjectId
        ? value.toHexString()
        : "";
  return ObjectId.isValid(raw) ? new ObjectId(raw) : null;
};

const toIdString = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value && typeof value === "object" && "$oid" in value) {
    return String((value as { $oid: unknown }).$oid);
  }
  return "";
};

const toStringValue = (value: unknown): string =>
  typeof value === "string" ? value : "";

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
};

const toNonNegativeInt = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
};

const toStatus = (value: unknown): SellerApplicationStatus => {
  const normalized = toStringValue(value).toLowerCase();
  return (SELLER_APPLICATION_STATUSES as readonly string[]).includes(normalized)
    ? (normalized as SellerApplicationStatus)
    : "pending";
};

const parseApplicationInput = (body: unknown): ParsedApplicationInput => {
  const raw = (body ?? {}) as Record<string, unknown>;
  const businessName =
    typeof raw.businessName === "string" ? raw.businessName.trim() : "";
  const businessDescription =
    typeof raw.businessDescription === "string"
      ? raw.businessDescription.trim()
      : "";
  const nidOrDocument =
    typeof raw.nidOrDocument === "string" ? raw.nidOrDocument.trim() : "";

  if (businessName.length < 2 || businessName.length > 80) {
    throw new AppError(
      400,
      "Business name must be between 2 and 80 characters.",
    );
  }

  if (businessDescription.length < 20 || businessDescription.length > 500) {
    throw new AppError(
      400,
      "Business description must be between 20 and 500 characters.",
    );
  }

  if (nidOrDocument.length < 5 || nidOrDocument.length > 50) {
    throw new AppError(
      400,
      "NID or document number must be between 5 and 50 characters.",
    );
  }

  return { businessName, businessDescription, nidOrDocument };
};

const toMyApplication = (
  doc: SellerApplicationDoc,
): MySellerApplication => ({
  applicationId: toIdString(doc._id),
  status: toStatus(doc.status),
  businessName: toStringValue(doc.businessName),
  businessDescription: toStringValue(doc.businessDescription),
  nidOrDocument: toStringValue(doc.nidOrDocument),
  submittedAt: toIsoString(doc.submittedAt ?? doc.createdAt),
  reviewedAt: toIsoString(doc.reviewedAt),
  reviewNote: toStringValue(doc.reviewNote),
  createdAt: toIsoString(doc.createdAt),
  updatedAt: toIsoString(doc.updatedAt),
});

const toAdminApplication = (
  raw: RawAdminApplication,
): AdminSellerApplication => ({
  applicationId: toIdString(raw._id),
  userId: toIdString(raw.userId),
  applicantName:
    toStringValue(raw.userDoc?.name).trim() || "Applicant unavailable",
  applicantEmail: toStringValue(raw.userDoc?.email).trim(),
  applicantPhone: toStringValue(raw.userDoc?.phone).trim(),
  applicantAddress: toStringValue(raw.userDoc?.address).trim(),
  applicantImage: toStringValue(raw.userDoc?.image).trim() || null,
  businessName: toStringValue(raw.businessName).trim(),
  businessDescription: toStringValue(raw.businessDescription).trim(),
  nidOrDocument: toStringValue(raw.nidOrDocument).trim(),
  status: toStatus(raw.status),
  submittedAt: toIsoString(raw.submittedAt ?? raw.createdAt),
  reviewedAt: toIsoString(raw.reviewedAt),
  reviewNote: toStringValue(raw.reviewNote),
  reviewedByName: toStringValue(raw.reviewerDoc?.name).trim(),
  reviewedByEmail: toStringValue(raw.reviewerDoc?.email).trim(),
  createdAt: toIsoString(raw.createdAt),
  updatedAt: toIsoString(raw.updatedAt),
});

const toAdminSummary = (
  raw?: RawAdminSummary,
): AdminSellerApplicationsSummary => ({
  total: toNonNegativeInt(raw?.total),
  pending: toNonNegativeInt(raw?.pending),
  approved: toNonNegativeInt(raw?.approved),
  rejected: toNonNegativeInt(raw?.rejected),
});

/** Returns the signed-in user's current seller application, if any. */
export const getMySellerApplication = async (
  req: Request,
): Promise<MySellerApplication | null> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  const userId = toObjectId(req.user.id);
  if (!userId) {
    throw new AppError(401, "Unauthorized. User account not found.");
  }

  const application = (await sellerApplicationsCollection.findOne({
    userId,
  })) as SellerApplicationDoc | null;

  return application ? toMyApplication(application) : null;
};

/** Creates a seller application, or resubmits a previously rejected one. */
export const submitSellerApplication = async (
  req: Request,
): Promise<MySellerApplication> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  const userId = toObjectId(req.user.id);
  if (!userId) {
    throw new AppError(401, "Unauthorized. User account not found.");
  }

  const user = (await userCollection.findOne({ _id: userId })) as {
    _id: ObjectId;
    role?: unknown;
    isBanned?: unknown;
  } | null;

  if (!user) {
    throw new AppError(401, "Unauthorized. User account not found.");
  }

  if (user.isBanned === true) {
    throw new AppError(
      403,
      "Your account is banned. Seller applications are disabled.",
    );
  }

  if (toStringValue(user.role) !== "user") {
    throw new AppError(
      403,
      "Only buyer accounts can submit a seller application.",
    );
  }

  const input = parseApplicationInput(req.body);
  const now = new Date();

  const existing = (await sellerApplicationsCollection.findOne({
    userId,
  })) as SellerApplicationDoc | null;

  if (existing?.status === "pending") {
    throw new AppError(
      409,
      "You already have a seller application waiting for review.",
    );
  }

  if (existing?.status === "approved") {
    throw new AppError(409, "Your seller application is already approved.");
  }

  const fields = {
    ...input,
    status: "pending" as const,
    submittedAt: now,
    updatedAt: now,
  };

  if (existing) {
    // Reapply after rejection: same document, fresh review cycle.
    const updated = (await sellerApplicationsCollection.findOneAndUpdate(
      { _id: existing._id, userId, status: "rejected" },
      {
        $set: fields,
        $unset: { reviewedBy: "", reviewedAt: "", reviewNote: "" },
      },
      { returnDocument: "after" },
    )) as SellerApplicationDoc | null;

    if (!updated) {
      throw new AppError(
        409,
        "Your application status changed. Please refresh and try again.",
      );
    }

    return toMyApplication(updated);
  }

  const doc: SellerApplicationDoc = {
    _id: new ObjectId(),
    userId,
    ...fields,
    createdAt: now,
  };

  try {
    await sellerApplicationsCollection.insertOne(doc);
  } catch (error) {
    // Concurrent submissions hit the unique userId index.
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === 11000
    ) {
      throw new AppError(
        409,
        "You already have a seller application on file.",
      );
    }
    throw error;
  }

  return toMyApplication(doc);
};

/** Lists seller applications for admins with search, status, and pagination. */
export const getAdminSellerApplications = async (
  req: Request,
): Promise<AdminSellerApplicationsResult> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "admin") {
    throw new AppError(403, "Only admins can view seller applications.");
  }

  const rawStatus = getQueryString(req.query.status).toLowerCase();
  const status = (
    SELLER_APPLICATION_STATUSES as readonly string[]
  ).includes(rawStatus)
    ? (rawStatus as SellerApplicationStatus)
    : "";

  const q = getQueryString(req.query.q).replace(/^#/, "").trim().slice(0, 100);

  const rawPage = Number(getQueryString(req.query.page));
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const rawLimit = Number(getQueryString(req.query.limit));
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(50, Math.floor(rawLimit))
      : 10;

  const filterStages: Document[] = [];

  if (status) {
    filterStages.push({ $match: { status } });
  }

  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    const searchConditions: Document[] = [
      { businessName: regex },
      { businessDescription: regex },
      { nidOrDocument: regex },
      { "userDoc.name": regex },
      { "userDoc.email": regex },
      { "userDoc.phone": regex },
    ];

    const qObjectId = toObjectId(q);
    if (qObjectId) {
      searchConditions.push({ userId: qObjectId }, { _id: qObjectId });
    }

    filterStages.push({ $match: { $or: searchConditions } });
  }

  const pipeline: Document[] = [
    {
      $lookup: {
        from: userCollection.collectionName,
        localField: "userId",
        foreignField: "_id",
        as: "userDocs",
      },
    },
    { $unwind: { path: "$userDocs", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCollection.collectionName,
        localField: "reviewedBy",
        foreignField: "_id",
        as: "reviewerDocs",
      },
    },
    { $unwind: { path: "$reviewerDocs", preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        userDoc: "$userDocs",
        reviewerDoc: "$reviewerDocs",
      },
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              pending: {
                $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
              },
              approved: {
                $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] },
              },
              rejected: {
                $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] },
              },
            },
          },
        ],
        meta: [...filterStages, { $count: "total" }],
        applications: [
          ...filterStages,
          { $sort: { submittedAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              userId: 1,
              businessName: 1,
              businessDescription: 1,
              nidOrDocument: 1,
              status: 1,
              submittedAt: 1,
              reviewedAt: 1,
              reviewNote: 1,
              createdAt: 1,
              updatedAt: 1,
              userDoc: {
                name: "$userDoc.name",
                email: "$userDoc.email",
                phone: "$userDoc.phone",
                address: "$userDoc.address",
                image: "$userDoc.image",
              },
              reviewerDoc: {
                name: "$reviewerDoc.name",
                email: "$reviewerDoc.email",
              },
            },
          },
        ],
      },
    },
  ];

  const rows = await sellerApplicationsCollection.aggregate(pipeline).toArray();
  const facet = (rows[0] ?? {}) as {
    applications?: RawAdminApplication[];
    meta?: { total?: unknown }[];
    summary?: RawAdminSummary[];
  };

  const applications = (facet.applications ?? []).map(toAdminApplication);
  const summary = facet.summary?.[0]
    ? toAdminSummary(facet.summary[0])
    : { ...EMPTY_ADMIN_SUMMARY };
  const total = toNonNegativeInt(facet.meta?.[0]?.total);
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return { applications, summary, total, page, limit, totalPages };
};

/** Approves or rejects a pending seller application. */
export const reviewSellerApplication = async (
  req: Request,
): Promise<SellerApplicationReviewResult> => {
  if (!req.user) {
    throw new AppError(401, "Unauthorized. Please sign in.");
  }

  if (req.user.role !== "admin") {
    throw new AppError(403, "Only admins can review seller applications.");
  }

  const reviewerId = toObjectId(req.user.id);
  if (!reviewerId) {
    throw new AppError(401, "Unauthorized. Admin account not found.");
  }

  const applicationId = toObjectId(String(req.params.id ?? ""));
  if (!applicationId) {
    throw new AppError(400, "Invalid seller application id.");
  }

  const body = (req.body ?? {}) as {
    status?: unknown;
    reviewNote?: unknown;
  };
  const decision = toStringValue(body.status).toLowerCase();

  if (decision !== "approved" && decision !== "rejected") {
    throw new AppError(
      400,
      "status must be either approved or rejected.",
    );
  }

  if (
    body.reviewNote !== undefined &&
    typeof body.reviewNote !== "string"
  ) {
    throw new AppError(400, "Review note must be text.");
  }

  const reviewNote =
    decision === "rejected" ? toStringValue(body.reviewNote).trim() : "";

  if (reviewNote.length > 300) {
    throw new AppError(400, "Review note must be 300 characters or fewer.");
  }

  const application = (await sellerApplicationsCollection.findOne({
    _id: applicationId,
  })) as SellerApplicationDoc | null;

  if (!application) {
    throw new AppError(404, "Seller application not found.");
  }

  if (application.status !== "pending") {
    throw new AppError(
      409,
      `This application has already been ${application.status}.`,
    );
  }

  const now = new Date();

  if (decision === "rejected") {
    const updated = await sellerApplicationsCollection.updateOne(
      { _id: applicationId, status: "pending" },
      {
        $set: {
          status: "rejected",
          reviewedBy: reviewerId,
          reviewedAt: now,
          reviewNote,
          updatedAt: now,
        },
      },
    );

    if (updated.matchedCount === 0) {
      throw new AppError(
        409,
        "This application was already reviewed. Please refresh.",
      );
    }

    return { applicationId: toIdString(applicationId), status: "rejected" };
  }

  // Approval promotes the applicant, so validate the account before claiming
  // the pending application for this review.
  const applicant = (await userCollection.findOne({
    _id: application.userId,
  })) as {
    _id: ObjectId;
    role?: unknown;
    isBanned?: unknown;
  } | null;

  if (!applicant) {
    throw new AppError(404, "Applicant account not found.");
  }

  if (applicant.isBanned === true) {
    throw new AppError(
      409,
      "This applicant is banned. Unban the account before approving.",
    );
  }

  if (toStringValue(applicant.role) !== "user") {
    throw new AppError(
      409,
      "This applicant is no longer a buyer account and cannot be approved here.",
    );
  }

  const updatedApplication = await sellerApplicationsCollection.updateOne(
    { _id: applicationId, status: "pending" },
    {
      $set: {
        status: "approved",
        reviewedBy: reviewerId,
        reviewedAt: now,
        updatedAt: now,
      },
      $unset: { reviewNote: "" },
    },
  );

  if (updatedApplication.matchedCount === 0) {
    throw new AppError(
      409,
      "This application was already reviewed. Please refresh.",
    );
  }

  const updatedUser = await userCollection.updateOne(
    { _id: application.userId, role: "user", isBanned: { $ne: true } },
    {
      $set: {
        role: "seller",
        sellerStatus: "approved",
        businessName: application.businessName,
        businessDescription: application.businessDescription,
        updatedAt: now,
      },
    },
  );

  if (updatedUser.modifiedCount === 0) {
    // Keep application and account consistent if the promotion failed.
    await sellerApplicationsCollection.updateOne(
      { _id: applicationId, status: "approved", reviewedBy: reviewerId },
      {
        $set: { status: "pending", updatedAt: new Date() },
        $unset: { reviewedBy: "", reviewedAt: "" },
      },
    );
    throw new AppError(
      409,
      "Could not promote the applicant. Their account may have changed.",
    );
  }

  return { applicationId: toIdString(applicationId), status: "approved" };
};
