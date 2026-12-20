import { Router } from "express";
import {
  verifyMetaWebhook,
  handleMetaWebhook,
} from "../controllers/whatsappWebhookController.js";
import { handleRazorpayWebhook } from "../controllers/paymentWebhookController.js";
import { handleRazorpaySubscriptionWebhook } from "../controllers/subscriptionController.js";
import { handleShiprocketWebhook } from "../controllers/shippingController.js";

const router = Router();

// Meta WhatsApp Webhook endpoints
router.get("/whatsapp", verifyMetaWebhook);
router.post("/whatsapp", handleMetaWebhook);

// Razorpay Payment Webhook endpoints (no URL fragment #...)
router.post("/razorpay-webhook", handleRazorpayWebhook);
router.post("/razorpay-subscription", handleRazorpaySubscriptionWebhook);

// Shiprocket B2B Tracking Webhook
router.post("/shipping-tracking", handleShiprocketWebhook);


export default router;
