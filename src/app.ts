import express from "express";
import cors from 'cors'
import apiRouter from "./routes/index.js";
import globalErrorHandler from "./middlewares/globalErrorHandler.js";
import dotenv from "dotenv";

dotenv.config();


const app = express()


app.use(cors(),);
app.use(express.json())


app.use('/api/v1', apiRouter )

app.use(globalErrorHandler)

app.get('/', (req, res) => {
    res.send({ success: true, message: 'Welcome to BecheDaw API' })
})

export default app