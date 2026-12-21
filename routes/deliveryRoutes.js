import { Router } from "express";
import {
  assignDeliveryPartner,
  getMyAssignedOrders,
  pickupOrder,
  outForDelivery,
  completeOrder,
  cancelWithReason,
  resendDeliveryOTP,
  getTechnicianEarnings,
  getTechnicianProfile,
  updateTechnicianProfile,
} from "../controllers/deliveryController.js";
import { validateUser } from "../middleware/validateUser.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";

const router = Router();

// All delivery operations require authenticated user
router.use(validateUser);

// Admin-only: Assign order to technician / delivery partner
router.post("/assign", authorizeRoles("admin"), assignDeliveryPartner);

// Technician / Delivery Person / Admin routes
router.use(authorizeRoles("technician", "admin"));

// View assigned tasks/deliveries
router.get("/my-orders", getMyAssignedOrders);

// Technician earnings & payout breakdown
router.get("/earnings", getTechnicianEarnings);

// Technician profile (contact number management)
router.get("/profile", getTechnicianProfile);
router.post("/profile", updateTechnicianProfile);
router.put("/profile", updateTechnicianProfile);
router.patch("/profile", updateTechnicianProfile);

// State change: Pick up product to send/dispatch
router.patch("/orders/:orderId/pickup", pickupOrder);

// State change: Mark order as out for delivery
router.patch("/orders/:orderId/out-for-delivery", outForDelivery);

// Resend consumer delivery OTP
router.post("/orders/:orderId/resend-otp", resendDeliveryOTP);

// Order Completed endpoint
router.patch("/orders/:orderId/complete", completeOrder);

// Cancel with reason API
router.patch("/orders/:orderId/cancel", cancelWithReason);

export default router;
