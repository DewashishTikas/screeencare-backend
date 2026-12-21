import crypto from "node:crypto";
import mongoose from "mongoose";
import Order from "../models/orderModel.js";
import Payment from "../models/paymentModel.js";
import Cart from "../models/cartModel.js";
import Product from "../models/productModel.js";
import Inventory from "../models/inventoryModel.js";
import { PhoneSticker } from "../models/offerModel.js";
import Address from "../models/addressModel.js";
import BusinessProfile from "../models/businessProfileModel.js";
import OrderStatusHistory from "../models/orderStatusHistoryModel.js";
import Notification from "../models/notificationModel.js";
import { sendCustomerOrderStatusWhatsApp } from "../utils/whatsappService.js";
import { recordPaymentWebhookEvent } from "./paymentWebhookController.js";
import {
  reserveOrDeductStockAtomically,
  finalizeReservedStock,
  releaseReservedStock,
  releaseStalePendingReservations,
} from "../utils/stockService.js";
import { redeemTopTenOfferForOrder } from "./offerController.js";
import {
  reserveOfferSlotForOrder,
  claimOfferOnPaymentVerified,
} from "../utils/firstTenStickerOfferService.js";
import OTP from "../models/OTPModel.js";
import { sendOTPEmail } from "../utils/sendingEmail.js";
import { issueDeliveryOtpForOrder } from "../utils/deliveryOtpService.js";

/**
 * POST /payments/send-otp
 * Sends a 6-digit email OTP to the authenticated user before initiating payment
 */
export async function sendPaymentOTP(req, res) {
  try {
    const email = String(req.user?.email || "").trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ success: false, error: "Authenticated user email is required." });
    }

    const otp = Math.floor(100000 + Math.random() * 900000);
    const expiresAt = new Date(Date.now() + 1000 * 60 * 5);

    await OTP.findOneAndUpdate(
      { email },
      { $set: { email, otp, expiresAt } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    await sendOTPEmail({
      userEmail: email,
      subject: "ApexGuard Payment Verification OTP",
      otp,
    });

    return res.status(200).json({
      success: true,
      message: "Payment verification OTP sent to your email.",
      email,
    });
  } catch (error) {
    console.error("sendPaymentOTP error:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to send payment verification OTP.",
    });
  }
}

/**
 * POST /payments/verify-otp
 * Verifies the 6-digit email OTP before proceeding to payment
 */
export async function verifyPaymentOTP(req, res) {
  try {
    const email = String(req.user?.email || "").trim().toLowerCase();
    const rawOtp = String(req.body?.otp || "").trim();

    if (!email) {
      return res.status(400).json({ success: false, error: "Authenticated user email is required." });
    }
    if (!/^\d{6}$/.test(rawOtp)) {
      return res.status(400).json({ success: false, error: "Please enter a valid 6-digit OTP." });
    }

    const record = await OTP.findOne({ email }).lean();
    if (!record || new Date(record.expiresAt) < new Date()) {
      return res.status(400).json({
        success: false,
        error: "OTP expired or not found. Please request a new OTP.",
      });
    }
    if (Number(record.otp) !== Number(rawOtp)) {
      return res.status(400).json({
        success: false,
        error: "Invalid OTP. Please check and try again.",
      });
    }

    await OTP.deleteOne({ email });
    return res.status(200).json({
      success: true,
      verified: true,
      message: "OTP verified.",
    });
  } catch (error) {
    console.error("verifyPaymentOTP error:", error);
    return res.status(500).json({ success: false, error: "Failed to verify OTP." });
  }
}

/**
 * Helper to call Razorpay Orders API using native fetch
 */
async function createRazorpayOrderOnGateway({ amountInPaise, currency = "INR", receipt, notes = {} }) {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    console.warn("Razorpay keys missing in environment variables. Generating mock gateway order ID for development.");
    return {
      id: `order_mock_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
      amount: amountInPaise,
      currency,
      receipt,
      status: "created",
    };
  }

  const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const response = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${basicAuth}`,
    },
    body: JSON.stringify({
      amount: amountInPaise,
      currency,
      receipt,
      notes,
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Razorpay API Error (${response.status}): ${errorBody}`);
  }

  return await response.json();
}

/**
 * POST /payments/create-order
 * Create an order and initialize Razorpay payment for Consumer or Business
 */
export async function createPaymentOrder(req, res) {
  try {
    const userId = req.user._id;
    const {
      shippingAddressId,
      shippingAddress: inlineShippingAddress,
      billingAddressId,
      billingAddress: inlineBillingAddress,
      customerType = "consumer", // "consumer" or "business"
      businessName,
      gstin,
      pan,
      items: directItems,
    } = req.body;

    // 1. Resolve shipping address
    let resolvedShipping = null;
    if (shippingAddressId && mongoose.isValidObjectId(shippingAddressId)) {
      resolvedShipping = await Address.findOne({ _id: shippingAddressId, userId }).lean();
    } else if (inlineShippingAddress) {
      resolvedShipping = inlineShippingAddress;
    }

    if (!resolvedShipping) {
      return res.status(400).json({
        success: false,
        error: "Valid shipping address is required",
      });
    }

    // 2. Resolve billing address
    let resolvedBilling = null;
    if (billingAddressId && mongoose.isValidObjectId(billingAddressId)) {
      resolvedBilling = await Address.findOne({ _id: billingAddressId, userId }).lean();
    } else if (inlineBillingAddress) {
      resolvedBilling = inlineBillingAddress;
    } else {
      resolvedBilling = resolvedShipping;
    }

    // Business details handling
    const isBusiness = customerType === "business" || resolvedBilling.addressType === "business";
    const finalBusinessName = businessName || resolvedBilling.businessName || resolvedShipping.businessName || null;
    const finalGstin = gstin || resolvedBilling.gstin || resolvedShipping.gstin || null;
    const finalPan = pan || resolvedBilling.pan || resolvedShipping.pan || null;

    if (isBusiness && !finalBusinessName) {
      return res.status(400).json({
        success: false,
        error: "Business name is required for business orders",
      });
    }

    if (isBusiness && shippingAddressId && mongoose.isValidObjectId(shippingAddressId)) {
      await BusinessProfile.findOneAndUpdate(
        { userId },
        { $set: { addressId: shippingAddressId } },
        { sort: { updatedAt: -1 } }
      );
    }

    // 3. Resolve items from direct input or from Cart
    const cartCustomerType = isBusiness ? "business" : "consumer";
    const cartFilter = isBusiness
      ? { userId, customerType: "business" }
      : { userId, customerType: { $ne: "business" } };
    let orderItemsRaw = [];
    const cart = await Cart.findOne(cartFilter).lean();

    if (Array.isArray(directItems) && directItems.length > 0) {
      orderItemsRaw = directItems;
    } else {
      if (!cart || !cart.items || cart.items.length === 0) {
        return res.status(400).json({
          success: false,
          error: "Cart is empty. Please add items to cart before proceeding to payment.",
        });
      }
      orderItemsRaw = cart.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
      }));
    }

    // Release any abandoned pending Razorpay reservations before checking stock
    await releaseStalePendingReservations({ userId });

    // 4. Verify products & check Inventory availability
    const productIds = orderItemsRaw.map((i) => i.productId);
    const [products, allMatchingProducts, stickersInItems, inventories] = await Promise.all([
      Product.find({ _id: { $in: productIds }, isActive: true }).lean(),
      Product.find({ _id: { $in: productIds } }).select("_id name isActive").lean(),
      PhoneSticker.find({ _id: { $in: productIds } }).lean(),
      Inventory.find({ productId: { $in: productIds } }),
    ]);

    const productMap = new Map(products.map((p) => [p._id.toString(), p]));
    const allProductMap = new Map(allMatchingProducts.map((p) => [p._id.toString(), p]));
    const stickerMap = new Map(stickersInItems.map((s) => [s._id.toString(), s]));
    const inventoryMap = new Map(inventories.map((inv) => [inv.productId.toString(), inv]));

    const validatedOrderItems = [];
    const orphanedCartProductIds = [];
    let resolvedFreeSticker = !isBusiness && cart?.freeSticker?.stickerId ? cart.freeSticker : null;
    let subtotal = 0;

    for (const item of orderItemsRaw) {
      const prodIdStr = item.productId.toString();
      const stickerMatch = stickerMap.get(prodIdStr);
      if (stickerMatch) {
        if (!isBusiness && !resolvedFreeSticker) {
          resolvedFreeSticker = {
            stickerId: stickerMatch._id,
            name: stickerMatch.name,
            sku: stickerMatch.sku || "STICKER-FREE",
            image: stickerMatch.image || "",
            quantity: 1,
          };
        }
        continue;
      }

      const product = productMap.get(prodIdStr);
      const inventory = inventoryMap.get(prodIdStr);

      if (!product) {
        const inactiveMatch = allProductMap.get(prodIdStr);
        if (inactiveMatch) {
          return res.status(400).json({
            success: false,
            error: `Product "${inactiveMatch.name}" is currently unavailable`,
          });
        }
        // Orphaned/deleted product ID sitting in cart.items (invisible to GET /cart)
        if (!Array.isArray(directItems) || directItems.length === 0) {
          orphanedCartProductIds.push(item.productId);
          continue;
        }
        return res.status(400).json({
          success: false,
          error: `Product with ID ${prodIdStr} is no longer available`,
        });
      }

      const availableQuantity = inventory ? inventory.availableQuantity : 15;
      if (item.quantity > availableQuantity) {
        return res.status(400).json({
          success: false,
          error: `Insufficient stock for product "${product.name}". Requested: ${item.quantity}, Available: ${availableQuantity}`,
          productId: product._id,
          availableQuantity,
        });
      }

      const lineTotal = product.price * item.quantity;
      subtotal += lineTotal;

      validatedOrderItems.push({
        productId: product._id,
        productNameSnapshot: product.name,
        skuSnapshot: product.sku,
        quantity: item.quantity,
        unitPrice: product.price,
        totalPrice: lineTotal,
      });
    }

    if (orphanedCartProductIds.length > 0) {
      await Cart.updateOne(
        cartFilter,
        { $pull: { items: { productId: { $in: orphanedCartProductIds } } } }
      );
    }

    if (validatedOrderItems.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Your cart has no available products. Please add an active product before proceeding to payment.",
      });
    }

    // 5. Calculate taxes and totals (standard 18% GST calculation)
    const tax = Math.round(subtotal * 0.18 * 100) / 100;
    const deliveryFee = subtotal >= 500 ? 0 : 50;
    const discount = 0;
    const grandTotal = subtotal + tax + deliveryFee - discount;

    // 6. Atomically reserve Stock & Inventory (with rollback if any item lacks stock)
    await reserveOrDeductStockAtomically(validatedOrderItems, { mode: "reserve" });

    // 7. Create internal Order
    const orderNumber = `ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const order = new Order({
      orderNumber,
      userId,
      customerType: isBusiness ? "business" : "consumer",
      items: validatedOrderItems,
      shippingAddress: {
        name: resolvedShipping.name,
        phone: resolvedShipping.phone,
        addressLine1: resolvedShipping.addressLine1,
        addressLine2: resolvedShipping.addressLine2 || "",
        city: resolvedShipping.city,
        state: resolvedShipping.state,
        pincode: resolvedShipping.pincode,
        landmark: resolvedShipping.landmark || "",
        addressType: resolvedShipping.addressType || (isBusiness ? "business" : "consumer"),
        businessName: finalBusinessName,
        gstin: finalGstin,
        pan: finalPan,
      },
      billingAddress: {
        name: resolvedBilling.name,
        phone: resolvedBilling.phone,
        addressLine1: resolvedBilling.addressLine1,
        addressLine2: resolvedBilling.addressLine2 || "",
        city: resolvedBilling.city,
        state: resolvedBilling.state,
        pincode: resolvedBilling.pincode,
        landmark: resolvedBilling.landmark || "",
        addressType: resolvedBilling.addressType || (isBusiness ? "business" : "consumer"),
        businessName: finalBusinessName,
        gstin: finalGstin,
        pan: finalPan,
      },
      subtotal,
      deliveryFee,
      discount,
      tax,
      grandTotal,
      freeSticker: resolvedFreeSticker
        ? {
            offerId: resolvedFreeSticker.offerId || null,
            stickerId: resolvedFreeSticker.stickerId,
            name: resolvedFreeSticker.name || "Free Phone Sticker",
            sku: resolvedFreeSticker.sku || "STICKER-FREE",
            image: resolvedFreeSticker.image || "",
            quantity: 1,
          }
        : undefined,
      paymentStatus: "pending",
      orderStatus: "pending",
      deliveryStatus: "pending",
    });

    const offerReservation = await reserveOfferSlotForOrder({
      orderItems: validatedOrderItems,
      userId,
      orderId: order._id,
    });
    if (offerReservation.reserved) {
      order.complimentaryItem = offerReservation.complimentaryItem;
      order.freeSticker = offerReservation.freeSticker;
    }

    await order.save();

    // 8. Create Razorpay Order
    const amountInPaise = Math.round(grandTotal * 100);
    const razorpayOrder = await createRazorpayOrderOnGateway({
      amountInPaise,
      currency: "INR",
      receipt: order.orderNumber,
      notes: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        customerType: isBusiness ? "business" : "consumer",
        businessName: finalBusinessName || "",
        gstin: finalGstin || "",
      },
    });

    // 9. Create pending payment record
    const payment = new Payment({
      orderId: order._id,
      userId,
      amount: grandTotal,
      paymentMethod: "razorpay",
      paymentStatus: "pending",
      razorpayOrderId: razorpayOrder.id,
      transactionId: razorpayOrder.id,
    });
    await payment.save();

    // 10. Log status history
    await OrderStatusHistory.create({
      orderId: order._id,
      status: "pending",
      changedBy: userId,
      notes: `Payment initiated. Razorpay Order ID: ${razorpayOrder.id}. Customer Type: ${order.customerType}`,
    });

    return res.status(201).json({
      success: true,
      message: "Order created successfully. Proceed to payment.",
      data: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        razorpayOrderId: razorpayOrder.id,
        amount: amountInPaise,
        currency: "INR",
        keyId: process.env.RAZORPAY_KEY_ID || "rzp_test_placeholder",
        customer: {
          name: req.user.name,
          email: req.user.email,
          phone: resolvedShipping.phone,
        },
        customerType: order.customerType,
        business: isBusiness
          ? {
              businessName: finalBusinessName,
              gstin: finalGstin,
              pan: finalPan,
            }
          : null,
        items: order.items,
        summary: {
          subtotal,
          tax,
          deliveryFee,
          grandTotal,
        },
      },
    });
  } catch (error) {
    console.error("Error in createPaymentOrder:", error);
    return res
      .status(error.statusCode || 500)
      .json({ success: false, error: error.message || "Internal server error" });
  }
}

/**
 * POST /payments/verify
 * Razorpay Secure Signature Verification and stock finalization
 */
export async function verifyPayment(req, res) {
  try {
    const userId = req.user._id;
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orderId,
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id) {
      return res.status(400).json({
        success: false,
        error: "razorpay_order_id and razorpay_payment_id are required",
      });
    }

    // 1. Locate Order
    let order = null;
    if (orderId) {
      if (mongoose.isValidObjectId(orderId)) {
        order = await Order.findOne({ _id: orderId, userId });
      } else {
        order = await Order.findOne({ orderNumber: String(orderId).trim(), userId });
      }
    }
    if (!order && (razorpay_order_id || razorpay_payment_id)) {
      const txCandidates = [razorpay_order_id, razorpay_payment_id].filter(Boolean);
      const paymentDoc = await Payment.findOne({
        userId,
        $or: [
          ...(razorpay_order_id ? [{ razorpayOrderId: razorpay_order_id }] : []),
          { transactionId: { $in: txCandidates } },
        ],
      });
      if (paymentDoc) {
        order = await Order.findById(paymentDoc.orderId);
      }
    }

    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    // If order already paid/confirmed (e.g. by webhook or a prior verify call), return success idempotently
    if (order.paymentStatus === "paid" || order.paymentStatus === "completed") {
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        data: {
          orderId: order._id,
          orderNumber: order.orderNumber,
          grandTotal: order.grandTotal,
          paymentStatus: order.paymentStatus,
          orderStatus: order.orderStatus,
          customerType: order.customerType,
          paymentId: razorpay_payment_id,
        },
      });
    }

    // 2. Cryptographic signature check
    const secret = process.env.RAZORPAY_KEY_SECRET;
    let isSignatureValid = false;

    if (!secret) {
      // In development fallback if keys are omitted
      console.warn("RAZORPAY_KEY_SECRET not configured. Accepting test verification.");
      isSignatureValid = true;
    } else if (razorpay_signature) {
      const payload = `${razorpay_order_id}|${razorpay_payment_id}`;
      const generatedSignature = crypto
        .createHmac("sha256", secret)
        .update(payload)
        .digest("hex");

      try {
        isSignatureValid = crypto.timingSafeEqual(
          Buffer.from(generatedSignature),
          Buffer.from(razorpay_signature)
        );
      } catch {
        isSignatureValid = false;
      }
    }

    // 3. Handle signature verification failure
    if (!isSignatureValid) {
      // Mark payment failed
      await Payment.findOneAndUpdate(
        { orderId: order._id },
        { paymentStatus: "failed", transactionId: razorpay_payment_id }
      );

      order.paymentStatus = "failed";
      await order.save();

      // Release reserved stock back to available stock
      await releaseReservedStock(order.items);

      await OrderStatusHistory.create({
        orderId: order._id,
        status: "failed",
        changedBy: userId,
        notes: `Signature verification failed for payment ID ${razorpay_payment_id}`,
      });

      return res.status(400).json({
        success: false,
        error: "Invalid Razorpay payment signature verification failed",
      });
    }

    // 4. Payment verified successfully! Atomically claim order so verify & webhook cannot run twice
    const claimedOrder = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: { $nin: ["paid", "completed"] } },
      { $set: { paymentStatus: "paid", orderStatus: "confirmed" } },
      { new: true }
    );

    if (!claimedOrder) {
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        data: {
          orderId: order._id,
          orderNumber: order.orderNumber,
          grandTotal: order.grandTotal,
          paymentStatus: order.paymentStatus,
          orderStatus: order.orderStatus,
          customerType: order.customerType,
          paymentId: razorpay_payment_id,
        },
      });
    }
    order = claimedOrder;

    await redeemTopTenOfferForOrder(order, order.userId);
    await claimOfferOnPaymentVerified({
      orderId: order._id,
      paymentReference: razorpay_payment_id || "",
    });

    // Update Payment
    const updatedPayment = await Payment.findOneAndUpdate(
      { orderId: order._id },
      {
        paymentStatus: "paid",
        razorpayOrderId: razorpay_order_id,
        transactionId: razorpay_payment_id,
      },
      { new: true }
    );

    // 5. Finalize inventory: Deduct actual stock and clear reservation
    await finalizeReservedStock(order.items);

    // 6. Clear items from User's Cart
    const purchasedProductIds = order.items.map((i) => i.productId.toString());
    const clearCartFilter =
      order.customerType === "business"
        ? { userId, customerType: "business" }
        : { userId, customerType: { $ne: "business" } };
    await Cart.findOneAndUpdate(
      clearCartFilter,
      {
        $pull: {
          items: {
            productId: { $in: purchasedProductIds },
          },
        },
        ...(order.freeSticker?.stickerId ? { $set: { freeSticker: null } } : {}),
      }
    );

    // 7. Record Order History
    await OrderStatusHistory.create({
      orderId: order._id,
      status: "confirmed",
      changedBy: userId,
      notes: `Payment completed via Razorpay. Payment ID: ${razorpay_payment_id}`,
    });

    // 8. Trigger confirmation notification & send delivery OTP for consumer orders
    await issueDeliveryOtpForOrder(order);

    await Notification.create({
      userId,
      type: "order_confirmed",
      title: "Order Confirmed!",
      message: `Your order #${order.orderNumber} for ₹${order.grandTotal} has been successfully placed.`,
      channel: "email",
      metadata: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal,
        paymentId: razorpay_payment_id,
        customerType: order.customerType,
      },
    });

    // 9. Record payment webhook event in database
    await recordPaymentWebhookEvent({
      event: "payment.captured",
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      orderId: order._id,
      userId,
      amount: order.grandTotal,
      currency: "INR",
      method: updatedPayment?.paymentMethod || "razorpay",
      status: "captured",
      signatureVerified: Boolean(secret && razorpay_signature),
      processed: true,
      processingNote: `Payment verified and recorded for order #${order.orderNumber}`,
      payload: {
        source: "verifyPayment",
        razorpay_order_id,
        razorpay_payment_id,
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal,
      },
    });

    // 10. Send Meta WhatsApp order confirmation to customer
    await sendCustomerOrderStatusWhatsApp({
      customerPhone: order.shippingAddress.phone,
      customerName: order.shippingAddress.name,
      order,
      eventType: "order_confirmed",
    });

    return res.status(200).json({
      success: true,
      message: "Payment verified and order confirmed successfully",
      data: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal,
        paymentStatus: order.paymentStatus,
        orderStatus: order.orderStatus,
        customerType: order.customerType,
        paymentId: razorpay_payment_id,
      },
    });
  } catch (error) {
    console.error("Error in verifyPayment:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * POST /payments/cancel
 * Cancel order attempt & release reserved inventory if user leaves/cancels payment
 */
export async function cancelPayment(req, res) {
  try {
    const userId = req.user._id;
    const { orderId } = req.body;

    const order = await Order.findOne({ _id: orderId, userId, paymentStatus: "pending" });
    if (!order) {
      const existingOrder = await Order.findOne({ _id: orderId, userId })
        .select("orderNumber paymentStatus orderStatus")
        .lean();
      if (
        existingOrder &&
        (existingOrder.paymentStatus === "paid" || existingOrder.paymentStatus === "completed")
      ) {
        return res.status(200).json({
          success: true,
          alreadyPaid: true,
          message: "Payment already completed",
          data: {
            orderNumber: existingOrder.orderNumber,
            paymentStatus: existingOrder.paymentStatus,
            orderStatus: existingOrder.orderStatus,
          },
        });
      }
      return res.status(404).json({ success: false, error: "Pending order not found" });
    }

    // Release reserved inventory & stock
    await releaseReservedStock(order.items);

    order.orderStatus = "cancelled";
    order.paymentStatus = "failed";
    await order.save();

    await OrderStatusHistory.create({
      orderId: order._id,
      status: "cancelled",
      changedBy: userId,
      notes: "Payment cancelled by user. Reserved stock released.",
    });

    return res.status(200).json({
      success: true,
      message: "Order and payment cancelled, inventory released",
    });
  } catch (error) {
    console.error("Error in cancelPayment:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}
