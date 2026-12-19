export type AppRole = "user" | "seller" | "admin";

export interface AuthenticatedUser {
  id: string;
  role: AppRole;
  sellerStatus?: string;
  isBanned: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
