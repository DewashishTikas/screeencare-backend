import mongoose from "mongoose";
import Order from "../models/orderModel.js";
import OrderStatusHistory from "../models/orderStatusHistoryModel.js";
import Delivery from "../models/deliveryModel.js";
import BusinessProfile from "../models/businessProfileModel.js";
import OrderRating from "../models/orderRatingModel.js";
import Product from "../models/productModel.js";
import Cart from "../models/cartModel.js";
import { reserveOrDeductStockAtomically } from "../utils/stockService.js";
import { redeemTopTenOfferForOrder } from "./offerController.js";

/**
 * POST /orders
 * Create a new order/booking with shipping address, scheduled slot, and delivery notes
 */
export async function createOrder(req, res) {
  try {
    const userId = req.user._id;
    const {
      items,
      shippingAddressId,
      shippingAddress,
      billingAddress,
      deliverySchedule,
      subtotal,
      deliveryFee = 0,
      discount = 0,
      tax = 0,
      grandTotal,
      customerType = "consumer",
      businessName = null,
      gstin = null,
    } = req.body;

    if (customerType !== "business") {
      const hasBizAccount = await BusinessProfile.exists({ userId });
      if (hasBizAccount) {
        return res.status(403).json({
          success: false,
          error: "You have a registered Business Account and cannot place Individual orders. Please prepare your Business plan first.",
        });
      }
    }

    if (customerType === "business" && shippingAddressId && mongoose.isValidObjectId(shippingAddressId)) {
      await BusinessProfile.findOneAndUpdate(
        { userId },
        { $set: { addressId: shippingAddressId } },
        { sort: { updatedAt: -1 } }
      );
    }

    const orderNumber = `SC-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

    const formattedShipping = {
      name: shippingAddress?.name || shippingAddress?.fullName || req.user.name || "Customer",
      phone: shippingAddress?.phone || req.user.phone || "9876543210",
      addressLine1: shippingAddress?.house || shippingAddress?.addressLine1 || "Doorstep Address",
      addressLine2: shippingAddress?.street || shippingAddress?.addressLine2 || "",
      city: shippingAddress?.city || "Bangalore",
      state: shippingAddress?.state || "Karnataka",
      pincode: shippingAddress?.pincode || "560001",
      landmark: shippingAddress?.landmark || "",
      addressType: shippingAddress?.addressType || (customerType === "business" ? "business" : "consumer"),
      businessName: customerType === "business" ? (businessName || shippingAddress?.businessName || null) : null,
      gstin: customerType === "business" ? (gstin || shippingAddress?.gstin || null) : null,
    };

    const finalBilling = billingAddress || formattedShipping;

    // Build order items
    let orderItems = [];
    if (Array.isArray(items) && items.length > 0) {
      orderItems = items.map((it) => ({
        productId: it.productId || it._id || new mongoose.Types.ObjectId(),
        productNameSnapshot: it.name || it.productName || "Screen Protector",
        skuSnapshot: it.sku || `SKU-${Date.now().toString().slice(-4)}`,
        quantity: it.quantity || 1,
        unitPrice: it.price || it.unitPrice || 449,
        totalPrice: (it.price || it.unitPrice || 449) * (it.quantity || 1),
      }));
    } else {
      orderItems = [
        {
          productId: new mongoose.Types.ObjectId(),
          productNameSnapshot: "ScreenCare Doorstep Protector",
          skuSnapshot: "SC-DEF-001",
          quantity: 1,
          unitPrice: grandTotal || 449,
          totalPrice: grandTotal || 449,
        },
      ];
    }

    const calculatedTotal =
      grandTotal || subtotal || orderItems.reduce((acc, curr) => acc + curr.totalPrice, 0);

    // Atomically deduct Stock & Inventory for COD orders (rolls back if any item lacks stock)
    if (Array.isArray(items) && items.length > 0) {
      await reserveOrDeductStockAtomically(orderItems, { mode: "deduct" });
    }

    const isBusinessCustomer = ["business", "b2b", "wholesale"].includes(
      String(customerType || "").toLowerCase()
    );
    const userCart = !isBusinessCustomer
      ? await Cart.findOne({ userId, customerType: { $ne: "business" } }).lean()
      : null;
    const resolvedFreeSticker =
      userCart?.freeSticker?.stickerId
        ? {
            offerId: userCart.freeSticker.offerId || null,
            stickerId: userCart.freeSticker.stickerId,
            name: userCart.freeSticker.name || "Free Phone Sticker",
            sku: userCart.freeSticker.sku || "STICKER-FREE",
            image: userCart.freeSticker.image || "",
            quantity: 1,
          }
        : undefined;

    const order = await Order.create({
      orderNumber,
      userId,
      customerType,
      items: orderItems,
      freeSticker: resolvedFreeSticker,
      shippingAddress: formattedShipping,
      billingAddress: finalBilling,
      subtotal: subtotal || calculatedTotal,
      deliveryFee,
      discount,
      tax,
      grandTotal: calculatedTotal,
      orderStatus: "confirmed",
      deliveryStatus: "pending",
      paymentStatus: "pending",
    });

    const deliveryNotes = [
      deliverySchedule?.instructions ? `Instructions: ${deliverySchedule.instructions}` : null,
      deliverySchedule?.date ? `Date: ${deliverySchedule.date.full || deliverySchedule.date}` : null,
      deliverySchedule?.slot ? `Slot: ${deliverySchedule.slot.time || deliverySchedule.slot}` : null,
    ]
      .filter(Boolean)
      .join(" | ");

    await Delivery.create({
      orderId: order._id,
      deliveryStatus: "pending",
      deliveryNotes: deliveryNotes || "Doorstep technician installation",
    });

    await OrderStatusHistory.create({
      orderId: order._id,
      status: "confirmed",
      note: "Booking confirmed. Technician will visit during scheduled slot.",
      updatedBy: userId,
    });

    await redeemTopTenOfferForOrder(order, userId);

    return res.status(201).json({
      success: true,
      message: "Order booked successfully",
      data: order,
    });
  } catch (error) {
    console.error("Error in createOrder:", error);
    return res.status(500).json({ success: false, error: "Internal server error creating order" });
  }
}

/**
 * GET /orders
 * Get all orders placed by the logged-in user
 */
export async function getUserOrders(req, res) {
  try {
    const userId = req.user._id;
    const { page = 1, limit = 10, status } = req.query;

    const query = { userId };
    if (status) {
      query.orderStatus = status;
    }

    const skip = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    const [orders, total] = await Promise.all([
      Order.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10))
        .lean(),
      Order.countDocuments(query),
    ]);

    return res.status(200).json({
      success: true,
      total,
      page: parseInt(page, 10),
      totalPages: Math.ceil(total / parseInt(limit, 10)),
      data: orders,
    });
  } catch (error) {
    console.error("Error in getUserOrders:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

function buildOrderLookupQuery(orderIdOrNumber, userId) {
  const clean = String(orderIdOrNumber || "").replace(/^#/, "").trim();
  if (mongoose.isValidObjectId(clean)) {
    return { _id: clean, userId };
  }
  return { orderNumber: clean, userId };
}

/**
 * GET /orders/:orderId
 * Get detailed order view including timeline/history and delivery tracking
 */
export async function getOrderDetails(req, res) {
  try {
    const userId = req.user._id;
    const { orderId } = req.params;

    const order = await Order.findOne(buildOrderLookupQuery(orderId, userId))
      .populate("assignedDeliveryPartnerId", "name phone email")
      .lean();
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    const [history, delivery] = await Promise.all([
      OrderStatusHistory.find({ orderId: order._id })
        .sort({ timestamp: 1 })
        .lean(),
      Delivery.findOne({ orderId: order._id }).lean(),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        ...order,
        timeline: history,
        delivery: delivery || null,
      },
    });
  } catch (error) {
    console.error("Error in getOrderDetails:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /orders/:orderId/invoice
 * Formatted invoice data for Consumer vs Business
 */
export async function getOrderInvoice(req, res) {
  try {
    const userId = req.user._id;
    const { orderId } = req.params;

    const order = await Order.findOne(buildOrderLookupQuery(orderId, userId)).lean();
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    const isBusiness = order.customerType === "business";

    // GST invoice breakdown (CGST 9% + SGST 9% for intra-state or IGST 18% for inter-state)
    const subtotal = order.subtotal;
    const tax = order.tax;
    const cgst = Math.round((tax / 2) * 100) / 100;
    const sgst = Math.round((tax / 2) * 100) / 100;

    const invoiceData = {
      invoiceNumber: `INV-${order.orderNumber}`,
      orderNumber: order.orderNumber,
      orderDate: order.createdAt,
      customerType: order.customerType,
      billedTo: {
        name: order.billingAddress.name,
        businessName: isBusiness ? order.billingAddress.businessName : null,
        gstin: isBusiness ? order.billingAddress.gstin : null,
        pan: isBusiness ? order.billingAddress.pan : null,
        address: `${order.billingAddress.addressLine1}, ${order.billingAddress.addressLine2 ? order.billingAddress.addressLine2 + ", " : ""}${order.billingAddress.city}, ${order.billingAddress.state} - ${order.billingAddress.pincode}`,
        phone: order.billingAddress.phone,
      },
      shippedTo: {
        name: order.shippingAddress.name,
        address: `${order.shippingAddress.addressLine1}, ${order.shippingAddress.addressLine2 ? order.shippingAddress.addressLine2 + ", " : ""}${order.shippingAddress.city}, ${order.shippingAddress.state} - ${order.shippingAddress.pincode}`,
        phone: order.shippingAddress.phone,
      },
      items: order.items.map((item) => ({
        productName: item.productNameSnapshot,
        sku: item.skuSnapshot,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: item.totalPrice,
      })),
      taxBreakdown: {
        taxableAmount: subtotal,
        cgst,
        sgst,
        totalTax: tax,
      },
      deliveryFee: order.deliveryFee,
      discount: order.discount,
      grandTotal: order.grandTotal,
      paymentStatus: order.paymentStatus,
    };

    return res.status(200).json({
      success: true,
      data: invoiceData,
    });
  } catch (error) {
    console.error("Error in getOrderInvoice:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * PATCH /orders/:orderId/cancel
 * Allows logged-in customer to cancel an order before delivery
 */
export async function cancelUserOrder(req, res) {
  try {
    const userId = req.user._id;
    const { orderId } = req.params;
    const { reason = "Cancelled by customer" } = req.body || {};

    const order = await Order.findOne(buildOrderLookupQuery(orderId, userId));
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }
    if (order.orderStatus === "delivered" || order.deliveryStatus === "delivered") {
      return res.status(400).json({ success: false, error: "Delivered orders cannot be cancelled" });
    }
    if (order.orderStatus === "cancelled") {
      return res.status(200).json({ success: true, message: "Order already cancelled", data: order });
    }

    order.orderStatus = "cancelled";
    order.deliveryStatus = "cancelled";
    await order.save();

    await OrderStatusHistory.create({
      orderId: order._id,
      status: "cancelled",
      changedBy: userId,
      notes: reason,
    });

    return res.status(200).json({
      success: true,
      message: "Order cancelled successfully",
      data: order,
    });
  } catch (error) {
    console.error("Error in cancelUserOrder:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /orders/:orderId/rating
 * Fetch order summary and existing rating for /rate page
 */
export async function getOrderRating(req, res) {
  try {
    const userId = req.user._id;
    const { orderId } = req.params;

    const order = await Order.findOne(buildOrderLookupQuery(orderId, userId)).lean();
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    const existingRating = await OrderRating.findOne({ orderId: order._id }).lean();

    return res.status(200).json({
      success: true,
      data: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        orderStatus: order.orderStatus,
        items: order.items || [],
        grandTotal: order.grandTotal,
        existingRating: existingRating || null,
      },
    });
  } catch (error) {
    console.error("Error in getOrderRating:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * POST /orders/:orderId/rating
 * Store customer order rating & feedback in MongoDB and update product ratings
 */
export async function submitOrderRating(req, res) {
  try {
    const userId = req.user._id;
    const { orderId } = req.params;
    const score = Number(req.body?.rating);
    const feedback = typeof req.body?.feedback === "string" ? req.body.feedback.trim() : "";

    if (!Number.isFinite(score) || score < 1 || score > 5) {
      return res.status(400).json({ success: false, error: "Rating must be between 1 and 5" });
    }

    const order = await Order.findOne(buildOrderLookupQuery(orderId, userId));
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    const existing = await OrderRating.findOne({ orderId: order._id });
    const saved = await OrderRating.findOneAndUpdate(
      { orderId: order._id },
      {
        orderId: order._id,
        orderNumber: order.orderNumber,
        userId,
        rating: score,
        feedback,
      },
      { upsert: true, new: true }
    );

    // Update Product.rating only on first rating submission for this order
    if (!existing && Array.isArray(order.items)) {
      for (const item of order.items) {
        if (!item.productId || !mongoose.isValidObjectId(item.productId)) continue;
        const prod = await Product.findById(item.productId);
        if (!prod) continue;
        const prevCount = prod.rating?.count || 0;
        const prevAvg = prod.rating?.average ?? 4.8;
        const nextCount = prevCount + 1;
        const nextAvg =
          prevCount === 0
            ? Math.round(score * 10) / 10
            : Math.round(((prevAvg * prevCount + score) / nextCount) * 10) / 10;
        prod.rating = { average: nextAvg, count: nextCount };
        await prod.save();
      }
    }

    return res.status(200).json({
      success: true,
      message: "Thank you for rating your order!",
      data: saved,
    });
  } catch (error) {
    console.error("Error in submitOrderRating:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}
