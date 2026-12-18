import express from "express";
import cors from 'cors'
import apiRouter from "./routes/index.js";
import globalErrorHandler from "./middlewares/globalErrorHandler.js";
import dotenv from "dotenv";
import { stripeWebhookController } from "./modules/payment/payment.controller.js";
import dashboardRouter from "./modules/dashboard/dashboard.route.js";

dotenv.config();


const app = express()


app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhookController,
);


app.use(cors(),);
app.use(express.json())


app.use('/api/v1', apiRouter )
// Canonical dashboard path requested by the seller overview page.
app.use('/api/dashboard', dashboardRouter)

app.use(globalErrorHandler)

app.get('/', (req, res) => {
    res.send({ success: true, message: 'Welcome to BecheDaw API' })
})

export default app