import { Request, Response, Router } from "express";
import {
  getAllUser,
  getSeller,
  getUsers,
  updateSeller,
  updateUser,
} from "./user.service.js";

const userRouter = Router()

userRouter.get('/', getAllUser)
userRouter.get('/users', getUsers)
userRouter.patch('/users/:id', updateUser)
userRouter.get('/sellers', getSeller)
userRouter.patch('/sellers/:id', updateSeller)

export default userRouter