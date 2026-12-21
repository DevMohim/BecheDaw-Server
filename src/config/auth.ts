import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { client, db } from "./db.js";
import { getClientOrigins } from "./client.js";

// The JWT issuer/audience defaults to baseURL, so this must resolve to the
// same origin as the web app that signs the tokens (the Vercel deployment).
// Fall back to CLIENT_URL / NEXT_PUBLIC_CLIENT_URL when BETTER_AUTH_URL is unset.
const authBaseURL =
  process.env.BETTER_AUTH_URL?.trim() ||
  getClientOrigins()[0] ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : undefined);

// Shares the same MongoDB database and secret as the web BetterAuth instance.
// The jwt plugin lets Express verify Bearer tokens issued by the web app.
export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: authBaseURL,
  database: mongodbAdapter(db, { client }),
  plugins: [jwt()],
});
