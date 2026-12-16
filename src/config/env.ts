import dotenv from "dotenv";

dotenv.config();

interface EnvConfig {
  PORT: number;
  NODE_ENV: "development" | "production" | "test";
  DB_NAME: string;
  MONGODB_URI: string | undefined;
}
const env: EnvConfig = {
  PORT: Number(process.env.PORT) || 8000,
  NODE_ENV: (process.env.NODE_ENV as EnvConfig["NODE_ENV"]) || "development",
  DB_NAME: process.env.DB_NAME || "BecheDaw",
  MONGODB_URI: process.env.MONGODB_URI,
};
export default env;
