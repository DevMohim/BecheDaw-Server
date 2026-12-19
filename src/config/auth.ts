import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { client, db } from "./db.js";

// Shares the same MongoDB database and secret as the web BetterAuth instance.
// The jwt plugin lets Express verify Bearer tokens issued by the web app.
export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  database: mongodbAdapter(db, { client }),
  plugins: [jwt()],
});
