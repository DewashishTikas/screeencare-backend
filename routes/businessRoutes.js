import { Router } from "express";
import { saveBusinessProfile, getBusinessProfile } from "../controllers/businessController.js";

const router = Router();

router.get("/profile", getBusinessProfile);
router.post("/profile", saveBusinessProfile);

export default router;
