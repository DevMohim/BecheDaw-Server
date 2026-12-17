export interface AuthenticatedUser {
  id: string;
  role: string;
  sellerStatus?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
