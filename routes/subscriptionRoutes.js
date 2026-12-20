import { Router } from "express";
import {
  getSubscriptionPlans,
  getMySubscription,
  initiateVendorSubscription,
  verifyVendorSubscriptionPayment,
  cancelVendorSubscription,
} from "../controllers/subscriptionController.js";
import { validateUser } from "../middleware/validateUser.js";

const router = Router();

router.get("/plans", getSubscriptionPlans);
router.get("/my", validateUser, getMySubscription);
router.post("/initiate", validateUser, initiateVendorSubscription);
router.post("/verify", validateUser, verifyVendorSubscriptionPayment);
router.post("/cancel", validateUser, cancelVendorSubscription);

export default router;
