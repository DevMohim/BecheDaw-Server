import { ObjectId } from "mongodb";

export type UserRole = "admin" | "user" | "seller";
export type SellerStatus = "pending" | "approved" | "rejected";

export interface UserDoc {
  _id: ObjectId;
  name: string;
  email: string;
  password?: string;
  profileImage: string;
  phone: string;
  address: string;
  role: UserRole;
  sellerStatus?: SellerStatus;
  businessName: string;
  businessDescription: string;
  isBanned: boolean;
  wishlist: ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}
