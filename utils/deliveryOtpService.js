import Delivery from "../models/deliveryModel.js";
import User from "../models/userModel.js";
import { sendOTPEmail } from "./sendingEmail.js";

/**
 * Generates (or resends) a 6-digit delivery verification OTP for a single consumer order
 * and emails it to the customer so the technician/delivery person can verify on delivery.
 */
export async function issueDeliveryOtpForOrder(order, { forceRegenerate = false } = {}) {
  try {
    if (!order || order.customerType !== "consumer") return null;

    let delivery = await Delivery.findOne({ orderId: order._id }).lean();
    let otp = delivery?.deliveryOtp || null;

    if (!otp || forceRegenerate) {
      otp = String(Math.floor(100000 + Math.random() * 900000));
      delivery = await Delivery.findOneAndUpdate(
        { orderId: order._id },
        { $set: { deliveryOtp: otp, deliveryOtpVerifiedAt: null } },
        { upsert: true, new: true }
      ).lean();
    }

    const customer = await User.findById(order.userId).select("email").lean();
    if (customer?.email) {
      await sendOTPEmail({
        userEmail: customer.email,
        subject: `ApexGuard Delivery OTP for Order #${order.orderNumber}`,
        otp,
      });
    }

    return otp;
  } catch (err) {
    console.warn("issueDeliveryOtpForOrder warning:", err?.message || err);
    return null;
  }
}
