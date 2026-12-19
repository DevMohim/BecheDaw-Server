import { Router } from "express";

import {
  requireAdmin,
  verifyAuth,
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
categoryRouter.get("/admin", verifyAuth, requireAdmin, getAdminCategories);
categoryRouter.post("/", verifyAuth, requireAdmin, createCategory);
categoryRouter.patch("/:id", verifyAuth, requireAdmin, updateCategory);
categoryRouter.delete("/:id", verifyAuth, requireAdmin, deleteCategory);

categoryRouter.get("/:slug", getCategoryBySlug);

export default categoryRouter;
