import { model, Schema } from "mongoose";

const paymentWebhookSchema = new Schema(
  {
    provider: {
      type: String,
      default: "razorpay",
      trim: true,
    },
    event: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    razorpayEventId: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    razorpayOrderId: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    razorpayPaymentId: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      default: null,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    amount: {
      type: Number,
      default: 0,
    },
    currency: {
      type: String,
      default: "INR",
      trim: true,
    },
    method: {
      type: String,
      default: null,
      trim: true,
    },
    status: {
      type: String,
      default: null,
      trim: true,
    },
    signatureVerified: {
      type: Boolean,
      default: false,
    },
    processed: {
      type: Boolean,
      default: false,
    },
    processingNote: {
      type: String,
      default: "",
    },
    payload: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

const PaymentWebhook = model("PaymentWebhook", paymentWebhookSchema);

export default PaymentWebhook;
