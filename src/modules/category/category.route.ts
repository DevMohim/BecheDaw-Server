import { Router } from "express";

import {
  requiredRole,
  verifyToken,
} from "../../middlewares/auth.middlewares.js";
import {
  createCategory,
  deleteCategory,
  getAdminCategories,
  getCategories,
  getCategoryBySlug,
  updateCategory,
} from "./category.service.js";

const categoryRouter = Router();

// Public marketplace categories.
categoryRouter.get("/", getCategories);

// Admin category management. `/admin` must stay above the public `/:slug`.
categoryRouter.get(
  "/admin",
  verifyToken,
  requiredRole("admin"),
  getAdminCategories,
);
categoryRouter.post("/", verifyToken, requiredRole("admin"), createCategory);
categoryRouter.patch(
  "/:id",
  verifyToken,
  requiredRole("admin"),
  updateCategory,
);
categoryRouter.delete(
  "/:id",
  verifyToken,
  requiredRole("admin"),
  deleteCategory,
);

categoryRouter.get("/:slug", getCategoryBySlug);

export default categoryRouter;
