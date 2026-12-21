import dotenv from "dotenv";

dotenv.config();

const readEnv = (name: string): string => process.env[name]?.trim() ?? "";

/** Returns a required env var, throwing a clear startup error when missing. */
const requiredEnv = (name: string): string => {
  const value = readEnv(name);
  if (!value) {
    throw new Error(`${name} is not defined in the environment variables.`);
  }
  return value;
};

const NODE_ENVS = ["development", "production", "test"] as const;
type NodeEnv = (typeof NODE_ENVS)[number];

const readNodeEnv = (): NodeEnv => {
  const raw = readEnv("NODE_ENV");
  return (NODE_ENVS as readonly string[]).includes(raw)
    ? (raw as NodeEnv)
    : "development";
};

interface EnvConfig {
  PORT: number;
  NODE_ENV: NodeEnv;
  DB_NAME: string;
  MONGODB_URI: string;
  CLOUDINARY_CLOUD_NAME: string;
  CLOUDINARY_API_KEY: string;
  CLOUDINARY_API_SECRET: string;
  GEMINI_API_KEY: string;
  GEMINI_API_MODEL: string;
}

const env: EnvConfig = {
  PORT: Number(readEnv("PORT")) || 8000,
  NODE_ENV: readNodeEnv(),
  DB_NAME: readEnv("DB_NAME") || "BecheDaw",
  MONGODB_URI: requiredEnv("MONGODB_URI"),
  CLOUDINARY_CLOUD_NAME: requiredEnv("CLOUDINARY_CLOUD_NAME"),
  CLOUDINARY_API_KEY: requiredEnv("CLOUDINARY_API_KEY"),
  CLOUDINARY_API_SECRET: requiredEnv("CLOUDINARY_API_SECRET"),
  // Optional: the assistant reports itself as not configured when unset.
  GEMINI_API_KEY: readEnv("GEMINI_API_KEY"),
  GEMINI_API_MODEL: readEnv("GEMINI_API_MODEL") || "gemini-3.5-flash-lite",
};

export default env;
