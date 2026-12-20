import express from "express";
import {
  getPublicCmsAll,
  getPublicCmsByKey,
  submitCareerApplication,
} from "../controllers/cmsController.js";

const router = express.Router();

router.get("/", getPublicCmsAll);
router.get("/:key", getPublicCmsByKey);
router.post("/careers/apply", submitCareerApplication);

export default router;
