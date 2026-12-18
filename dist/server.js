import "dotenv/config";
import app from "./app.js";
import env from "./config/env.js";
import { connectToMongoDB } from "./config/db.js";
import dotenv from "dotenv";
dotenv.config();
const PORT = env.PORT || 8000;
async function startServer() {
    await connectToMongoDB();
    app.listen(PORT, () => {
        console.log(`Server is running on port ${PORT}`);
    });
}
startServer();
