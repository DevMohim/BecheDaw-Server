import { MongoClient, Db } from "mongodb";
import env from "./env.js";

const uri = env.MONGODB_URI;
if (!uri) {
  throw new Error("MONGODB_URI is not defined in the environment variables.");
}

const client = new MongoClient(uri);

export const db: Db = client.db();

export async function connectToMongoDB(): Promise<MongoClient> {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.error("MongoDB connection failed:", err);
    throw err;
  }
}
