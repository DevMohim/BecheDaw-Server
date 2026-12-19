import { Router } from "express";
import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import {
  getAllUser,
  getSeller,
  getUsers,
  updateSeller,
  updateUser,
} from "./user.service.js";

const userRouter = Router();

// Every user/seller management route is admin-only.
userRouter.use(verifyToken, requiredRole("admin"));

userRouter.get("/", getAllUser);
userRouter.get("/users", getUsers);
userRouter.patch("/users/:id", updateUser);
userRouter.get("/sellers", getSeller);
userRouter.patch("/sellers/:id", updateSeller);

export default userRouter;
