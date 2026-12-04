import { Router } from "express";
import {
  verifyMetaWebhook,
  handleMetaWebhook,
} from "../controllers/whatsappWebhookController.js";
import { handleRazorpayWebhook } from "../controllers/paymentWebhookController.js";

const router = Router();

// Meta WhatsApp Webhook endpoints
router.get("/whatsapp", verifyMetaWebhook);
router.post("/whatsapp", handleMetaWebhook);

// Razorpay Payment Webhook endpoint
router.post("/razorpay-webhook#347893897", handleRazorpayWebhook);

// Razorpay Payment Webhook endpoint
router.post("/razorpay", handleRazorpayWebhook);

export default router;
