import { Router } from "express";
import {
  saveBusinessProfile,
  getBusinessProfile,
  getVendorStatus,
  registerVendor,
  createVendorSubscriptionOrder,
  verifyVendorSubscription,
} from "../controllers/businessController.js";
import {
  checkBusinessShippingServiceability,
  getBusinessOrderTracking,
} from "../controllers/shippingController.js";
import { validateUser } from "../middleware/validateUser.js";

const router = Router();

router.get("/profile", getBusinessProfile);
router.post("/profile", saveBusinessProfile);

// Authenticated vendor onboarding & subscription flow
router.get("/vendor-status", validateUser, getVendorStatus);
router.post("/register", validateUser, registerVendor);
router.post("/subscription/create-order", validateUser, createVendorSubscriptionOrder);
router.post("/subscription/verify", validateUser, verifyVendorSubscription);

// Business customer B2B shipping serviceability & order tracking
router.post("/shipping/serviceability", validateUser, checkBusinessShippingServiceability);
router.get("/orders/:orderId/tracking", validateUser, getBusinessOrderTracking);

export default router;
