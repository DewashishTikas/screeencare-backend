import { Router } from "express";
import { submitTechnicianApplication } from "../controllers/technicianApplicationController.js";

const router = Router();

// Public route for submitting a technician application
router.post("/", submitTechnicianApplication);

export default router;
