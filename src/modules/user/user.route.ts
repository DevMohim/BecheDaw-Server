import { Request, Response, Router } from "express";
import { getAllUser, getSeller, getUsers } from "./user.service.js";

const userRouter = Router()

userRouter.get('/', getAllUser)
userRouter.get('/users', getUsers)
userRouter.get('/sellers', getSeller)

export default userRouter