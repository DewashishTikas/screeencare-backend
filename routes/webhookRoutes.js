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

// Razorpay Payment Webhook endpoints (no URL fragment #...)
router.post("/razorpay-webhook", handleRazorpayWebhook);


export default router;
