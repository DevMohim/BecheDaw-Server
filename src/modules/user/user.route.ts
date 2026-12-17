import { Request, Response, Router } from "express";
import { getAllUser, getSeller, getUsers, updateSeller } from "./user.service.js";

const userRouter = Router()

userRouter.get('/', getAllUser)
userRouter.get('/users', getUsers)
userRouter.get('/sellers', getSeller)
userRouter.patch('/sellers/:id', updateSeller)

export default userRouter