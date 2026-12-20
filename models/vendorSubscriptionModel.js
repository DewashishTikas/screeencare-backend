import { model, Schema } from "mongoose";

const vendorSubscriptionSchema = new Schema(
  {
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    planId: {
      type: Schema.Types.ObjectId,
      ref: "SubscriptionPlan",
      required: true,
    },
    planSlug: {
      type: String,
      required: true,
      enum: ["starter", "growth", "premium"],
    },
    billingCycle: {
      type: String,
      enum: ["monthly", "yearly"],
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "authenticated", "active", "past_due", "cancelled", "expired"],
      default: "pending",
      index: true,
    },
    razorpaySubscriptionId: {
      type: String,
      default: "",
      index: true,
    },
    razorpayOrderId: {
      type: String,
      default: "",
      index: true,
    },
    currentPeriodStart: {
      type: Date,
      default: null,
    },
    currentPeriodEnd: {
      type: Date,
      default: null,
    },
    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },
    switchMode: {
      type: String,
      enum: ["immediate", "at_period_end"],
      default: "immediate",
    },
    scheduledPlanSlug: {
      type: String,
      enum: ["", "starter", "growth", "premium"],
      default: "",
    },
    scheduledBillingCycle: {
      type: String,
      enum: ["", "monthly", "yearly"],
      default: "",
    },
  },
  { timestamps: true }
);

const VendorSubscription = model("VendorSubscription", vendorSubscriptionSchema);

export default VendorSubscription;
