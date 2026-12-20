import crypto from "node:crypto";
import Order from "../models/orderModel.js";
import Payment from "../models/paymentModel.js";
import Cart from "../models/cartModel.js";
import Inventory from "../models/inventoryModel.js";
import OrderStatusHistory from "../models/orderStatusHistoryModel.js";
import Notification from "../models/notificationModel.js";
import PaymentWebhook from "../models/paymentWebhookModel.js";
import { finalizeReservedStock, releaseReservedStock } from "../utils/stockService.js";
import { redeemTopTenOfferForOrder } from "./offerController.js";
import {
  claimOfferOnPaymentVerified,
  releaseOfferReservation,
} from "../utils/firstTenStickerOfferService.js";

/**
 * Helper to store a Razorpay webhook event in the database (idempotent per paymentId + event).
 */
export async function recordPaymentWebhookEvent({
  event,
  razorpayEventId = null,
  razorpayOrderId = null,
  razorpayPaymentId = null,
  orderId = null,
  userId = null,
  amount = 0,
  currency = "INR",
  method = null,
  status = null,
  signatureVerified = false,
  processed = true,
  processingNote = "",
  payload = {},
}) {
  if (razorpayEventId) {
    const existingByEvent = await PaymentWebhook.findOne({ razorpayEventId });
    if (existingByEvent) return existingByEvent;
  }

  if (razorpayPaymentId && event) {
    const existingByPayment = await PaymentWebhook.findOne({ razorpayPaymentId, event });
    if (existingByPayment) return existingByPayment;
  }

  return await PaymentWebhook.create({
    provider: "razorpay",
    event,
    razorpayEventId,
    razorpayOrderId,
    razorpayPaymentId,
    orderId,
    userId,
    amount,
    currency,
    method,
    status,
    signatureVerified,
    processed,
    processingNote,
    payload,
  });
}

/**
 * POST /webhooks/razorpay
 * Receives Razorpay webhook callbacks (payment.captured, order.paid, payment.failed),
 * verifies HMAC signature when configured, stores the payload in MongoDB, and updates order/payment state.
 */
export async function handleRazorpayWebhook(req, res) {
  try {
    const signature = req.headers["x-razorpay-signature"];
    const razorpayEventId = req.headers["x-razorpay-event-id"] || null;
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const rawBody = req.rawBody ? req.rawBody.toString("utf8") : JSON.stringify(req.body || {});
    console.log("recieved rawbody")
    let signatureVerified = false;
    if (webhookSecret) {
      if (!signature) {
        await PaymentWebhook.create({
          provider: "razorpay",
          event: req.body?.event || "unknown",
          razorpayEventId,
          signatureVerified: false,
          processed: false,
          processingNote: "Missing x-razorpay-signature header",
          payload: req.body || {},
        });
        return res.status(400).json({ success: false, error: "Missing Razorpay webhook signature" });
      }
      console.log("rzp signature")
      const expectedSignature = crypto
        .createHmac("sha256", webhookSecret)
        .update(rawBody)
        .digest("hex");

      const sigBuf = Buffer.from(String(signature));
      const expBuf = Buffer.from(expectedSignature);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        await PaymentWebhook.create({
          provider: "razorpay",
          event: req.body?.event || "unknown",
          razorpayEventId,
          signatureVerified: false,
          processed: false,
          processingNote: "Invalid Razorpay webhook signature",
          payload: req.body || {},
        });
        return res.status(400).json({ success: false, error: "Invalid Razorpay webhook signature" });
      }
      signatureVerified = true;
    }

    const body = req.body || {};
    const event = body.event || "unknown";
    const paymentEntity = body.payload?.payment?.entity || null;
    const orderEntity = body.payload?.order?.entity || null;

    const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id || null;
    const razorpayPaymentId = paymentEntity?.id || null;
    const amountInPaise = paymentEntity?.amount ?? orderEntity?.amount ?? 0;
    const amount = Math.round(Number(amountInPaise)) / 100;
    const currency = paymentEntity?.currency || orderEntity?.currency || "INR";
    const method = paymentEntity?.method || null;
    const status = paymentEntity?.status || orderEntity?.status || null;

    // Locate related Payment and Order
    let paymentDoc = null;
    const txCandidates = [razorpayOrderId, razorpayPaymentId].filter(Boolean);
    if (txCandidates.length > 0) {
      paymentDoc = await Payment.findOne({
        $or: [
          ...(razorpayOrderId ? [{ razorpayOrderId }] : []),
          { transactionId: { $in: txCandidates } },
        ],
      });
    }

    let order = null;
    if (paymentDoc?.orderId) {
      order = await Order.findById(paymentDoc.orderId);
    } else if (paymentEntity?.notes?.orderId) {
      order = await Order.findById(paymentEntity.notes.orderId);
    }

    let processingNote = "Webhook received and stored";
    console.log('Webhook working');
    if ((event === "payment.captured" || event === "order.paid") && order) {
      const claimedOrder = await Order.findOneAndUpdate(
        { _id: order._id, paymentStatus: { $nin: ["paid", "completed"] } },
        { $set: { paymentStatus: "paid", orderStatus: "confirmed" } },
        { new: true }
      );

      if (claimedOrder) {
        order = claimedOrder;
        if (paymentDoc) {
          paymentDoc.paymentStatus = "paid";
          if (razorpayOrderId && !paymentDoc.razorpayOrderId) {
            paymentDoc.razorpayOrderId = razorpayOrderId;
          }
          if (razorpayPaymentId) paymentDoc.transactionId = razorpayPaymentId;
          if (method && ["cod", "razorpay", "stripe", "upi", "card", "netbanking", "wallet"].includes(method)) {
            paymentDoc.paymentMethod = method;
          }
          await paymentDoc.save();
        }

        await finalizeReservedStock(order.items);
        await redeemTopTenOfferForOrder(order, order.userId);
        await claimOfferOnPaymentVerified({
          orderId: order._id,
          paymentReference: razorpayPaymentId || "",
        });

        const purchasedProductIds = order.items.map((item) => item.productId);
        const clearCartFilter =
          order.customerType === "business"
            ? { userId: order.userId, customerType: "business" }
            : { userId: order.userId, customerType: { $ne: "business" } };
        await Cart.findOneAndUpdate(
          clearCartFilter,
          {
            $pull: { items: { productId: { $in: purchasedProductIds } } },
            ...(order.freeSticker?.stickerId ? { $set: { freeSticker: null } } : {}),
          }
        );

        await OrderStatusHistory.create({
          orderId: order._id,
          status: "confirmed",
          changedBy: order.userId,
          notes: `Confirmed via Razorpay webhook (${event}). Payment ID: ${razorpayPaymentId || "N/A"}`,
        });

        await Notification.create({
          userId: order.userId,
          type: "order_confirmed",
          title: "Order Confirmed!",
          message: `Your order #${order.orderNumber} for ₹${order.grandTotal} has been confirmed.`,
          channel: "email",
          metadata: {
            orderId: order._id,
            orderNumber: order.orderNumber,
            grandTotal: order.grandTotal,
            paymentId: razorpayPaymentId,
          },
        });

        processingNote = `Order #${order.orderNumber} confirmed via ${event}`;
      } else {
        if (paymentDoc && paymentDoc.paymentStatus !== "paid") {
          paymentDoc.paymentStatus = "paid";
          if (razorpayOrderId && !paymentDoc.razorpayOrderId) {
            paymentDoc.razorpayOrderId = razorpayOrderId;
          }
          if (razorpayPaymentId) paymentDoc.transactionId = razorpayPaymentId;
          await paymentDoc.save();
        }
        processingNote = `Order #${order.orderNumber} already confirmed; webhook logged`;
      }
    } else if (event === "payment.failed" && order && order.paymentStatus === "pending") {
      if (paymentDoc) {
        paymentDoc.paymentStatus = "failed";
        if (razorpayPaymentId) paymentDoc.transactionId = razorpayPaymentId;
        await paymentDoc.save();
      }

      await releaseReservedStock(order.items);
      await releaseOfferReservation({ orderId: order._id, status: "RELEASED" });

      order.paymentStatus = "failed";
      order.orderStatus = "cancelled";
      await order.save();

      await OrderStatusHistory.create({
        orderId: order._id,
        status: "cancelled",
        changedBy: order.userId,
        notes: `Payment failed via Razorpay webhook. Payment ID: ${razorpayPaymentId || "N/A"}`,
      });

      processingNote = `Order #${order.orderNumber} marked failed via payment.failed webhook`;
    }

    const webhookDoc = await recordPaymentWebhookEvent({
      event,
      razorpayEventId,
      razorpayOrderId,
      razorpayPaymentId,
      orderId: order?._id || null,
      userId: order?.userId || null,
      amount,
      currency,
      method,
      status,
      signatureVerified,
      processed: true,
      processingNote,
      payload: body,
    });

    return res.status(200).json({
      success: true,
      received: true,
      webhookId: webhookDoc._id,
      processingNote,
    });
  } catch (error) {
    console.error("Error in handleRazorpayWebhook:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}
