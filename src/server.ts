import "dotenv/config";
import app from "./app.js";
import env from "./config/env.js";
import { connectToMongoDB } from "./config/db.js";
import dotenv from "dotenv";

dotenv.config();

const PORT = env.PORT || 8000;

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error);
});

async function startServer() {
  await connectToMongoDB();

  const server = app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(
        `Port ${PORT} is already in use. Stop the other server process or set PORT to a free port.`,
      );
    } else {
      console.error("Server error:", error);
    }
    process.exit(1);
  });
}

startServer().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});
