import { Router } from "express";
import {
  submitTechnicianApplication,
  getMyLatestTechnicianApplication,
} from "../controllers/technicianApplicationController.js";
import { validateUser } from "../middleware/validateUser.js";

const router = Router();

// Protected routes: user must be logged in
router.get("/my-latest", validateUser, getMyLatestTechnicianApplication);
router.post("/", validateUser, submitTechnicianApplication);

export default router;
