import { Router } from "express";
import { submitTechnicianApplication } from "../controllers/technicianApplicationController.js";
import { validateUser } from "../middleware/validateUser.js";

const router = Router();

// Protected route: user must be logged in before applying as a technician
router.post("/", validateUser, submitTechnicianApplication);

export default router;
