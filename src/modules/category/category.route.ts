import { Router } from "express";
import { getCategories } from "./category.service.js";

const categoryRouter = Router();

categoryRouter.get("/", getCategories);

export default categoryRouter;
